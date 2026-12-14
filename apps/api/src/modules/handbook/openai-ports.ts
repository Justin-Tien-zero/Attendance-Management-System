import type { Env } from '../../config/env';
import { answerLanguageRule } from './answer-language';
import {
  AnswerError,
  EmbeddingError,
  type AnswerPort,
  type AnswerRequest,
  type AnswerResult,
  type EmbeddingKind,
  type EmbeddingPort,
} from './ports';

/**
 * 以 OpenAI 的 HTTP API 實作嵌入與生成。
 *
 * 不使用官方 SDK：這裡只呼叫兩個端點，而 SDK 會把整個供應商的介面面積
 * 拉進相依樹。少一個相依就少一份供應鏈風險，這個專案處理的是公司內部文件。
 */

const EMBEDDINGS_URL = 'https://api.openai.com/v1/embeddings';
const CHAT_URL = 'https://api.openai.com/v1/chat/completions';

const DEFAULT_EMBEDDING_MODEL = 'text-embedding-3-small';

interface Deps {
  env: Env;
  /** 供測試注入 */
  fetchImpl?: typeof fetch;
}

async function post(
  url: string,
  body: unknown,
  deps: Required<Pick<Deps, 'env'>> & { fetchImpl: typeof fetch },
): Promise<unknown> {
  const response = await deps.fetchImpl(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${deps.env.OPENAI_API_KEY ?? ''}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    // 使用者正在等結果，等待必須有上限
    signal: AbortSignal.timeout(deps.env.HANDBOOK_TIMEOUT_MS),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`${response.status}${detail ? `：${detail.slice(0, 300)}` : ''}`);
  }
  return response.json();
}

export class OpenAiEmbedding implements EmbeddingPort {
  readonly model: string;
  readonly dimensions = 1536;
  private readonly env: Env;
  private readonly fetchImpl: typeof fetch;

  constructor({ env, fetchImpl }: Deps) {
    this.env = env;
    this.model = env.HANDBOOK_EMBEDDING_MODEL ?? DEFAULT_EMBEDDING_MODEL;
    this.fetchImpl = fetchImpl ?? fetch;
  }

  // OpenAI 的嵌入端點沒有內容／問句之分，參數收下但不使用
  async embed(texts: string[], _kind: EmbeddingKind): Promise<Float32Array[]> {
    if (texts.length === 0) return [];
    try {
      const json = (await post(
        EMBEDDINGS_URL,
        { model: this.model, input: texts },
        { env: this.env, fetchImpl: this.fetchImpl },
      )) as { data?: { embedding?: number[]; index?: number }[] };

      const rows = json.data ?? [];
      if (rows.length !== texts.length) {
        throw new Error(`回傳的向量數量 ${rows.length} 與輸入的 ${texts.length} 不符`);
      }
      // 回應不保證依輸入順序，依 index 歸位；錯位會讓整批語料的向量對到錯的內容
      const ordered = [...rows].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
      return ordered.map((row) => Float32Array.from(row.embedding ?? []));
    } catch (error) {
      throw new EmbeddingError(error instanceof Error ? error.message : String(error), {
        cause: error,
      });
    }
  }
}

/**
 * 作答的指示。
 *
 * 三條約束：只用提供的內容、用指定的語言、如實回報有沒有依據。
 * 第三條是拒答機制的骨幹——它讓「找不到答案」成為一個結構化的結果，
 * 而不是要靠解析自由文字去猜模型是不是在婉轉地說它不知道。
 */
function buildPrompt(request: AnswerRequest): string {
  const blocks = request.context
    .map((c, i) => {
      const parts = [
        `[${i}] ${c.chapter} › ${c.sectionZh || c.sectionEn}`,
        c.contentEn && `EN: ${c.contentEn}`,
        c.contentZh && `ZH: ${c.contentZh}`,
      ].filter(Boolean);
      return parts.join('\n');
    })
    .join('\n\n');

  return [
    '你是員工手冊的查詢助理。以下是從手冊中檢索到的段落，每段以 [編號] 標示。',
    '',
    blocks,
    '',
    `請回答這個問題：${request.question}`,
    '',
    '規則：',
    `1. 只能根據上述段落作答。段落中沒有寫到的事情，一律視為手冊未涵蓋。`,
    `2. 絕對不要用你自己的知識補充手冊沒有寫的內容。這份手冊載有特定地區的稅務與法定給付規定，以通則作答會產生看似合理但實際錯誤的答案。`,
    `3. ${answerLanguageRule(request.locale)}`,
    `4. 找不到依據時，grounded 設為 false，answer 說明手冊中查不到並建議洽詢人資，usedContextIndices 留空陣列。`,
    '',
    '以 JSON 回覆，格式為：',
    '{"grounded": boolean, "answer": string, "usedContextIndices": number[]}',
  ].join('\n');
}

export class OpenAiAnswer implements AnswerPort {
  readonly model: string;
  private readonly env: Env;
  private readonly fetchImpl: typeof fetch;

  constructor({ env, fetchImpl }: Deps) {
    this.env = env;
    this.model = env.HANDBOOK_ANSWER_MODEL ?? 'gpt-4o-mini';
    this.fetchImpl = fetchImpl ?? fetch;
  }

  async answer(request: AnswerRequest): Promise<AnswerResult> {
    try {
      const json = (await post(
        CHAT_URL,
        {
          model: this.model,
          messages: [{ role: 'user', content: buildPrompt(request) }],
          response_format: { type: 'json_object' },
          temperature: 0,
        },
        { env: this.env, fetchImpl: this.fetchImpl },
      )) as { choices?: { message?: { content?: string } }[] };

      const content = json.choices?.[0]?.message?.content;
      if (!content) throw new Error('回應不含內容');

      const parsed = JSON.parse(content) as Partial<AnswerResult>;
      if (typeof parsed.answer !== 'string' || typeof parsed.grounded !== 'boolean') {
        throw new Error('回應的結構不符預期');
      }

      const indices = Array.isArray(parsed.usedContextIndices)
        ? parsed.usedContextIndices.filter(
            (i): i is number => Number.isInteger(i) && i >= 0 && i < request.context.length,
          )
        : [];

      return {
        grounded: parsed.grounded,
        answer: parsed.answer,
        // 沒有依據就不該有來源——附上來源會讓使用者誤以為答案有出處
        usedContextIndices: parsed.grounded ? indices : [],
      };
    } catch (error) {
      throw new AnswerError(error instanceof Error ? error.message : String(error), {
        cause: error,
      });
    }
  }
}
