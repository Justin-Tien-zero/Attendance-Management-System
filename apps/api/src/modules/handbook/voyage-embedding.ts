import type { Env } from '../../config/env';
import { EmbeddingError, type EmbeddingKind, type EmbeddingPort } from './ports';

/**
 * 以 Voyage AI 產生向量。
 *
 * 選它有三個理由：Anthropic 自己沒有嵌入模型而官方文件就指向這一家；
 * 它的多語檢索品質是主打，而這份語料是中英對照；免費額度兩億 tokens，
 * 本專案全量索引約三萬五千 tokens，實務上不會產生費用。
 *
 * 金鑰由 MongoDB Atlas 發放（AI Model APIs → Create model API key），
 * 端點也在 Atlas 網域下——Voyage 已併入 MongoDB，舊的 api.voyageai.com 是另一套。
 */

const EMBEDDINGS_URL = 'https://ai.mongodb.com/v1/embeddings';

/** 預設用 voyage-4：中英對照的語料，多語檢索品質比每百萬 token 幾分錢重要。 */
const DEFAULT_MODEL = 'voyage-4';
const DEFAULT_DIMENSIONS = 1024;

/**
 * 重試的額度。
 *
 * 兩種用途的忍耐度天差地遠：使用者在畫面前等答案，多等十秒不如早點說
 * 「暫時不可用」；批次匯入是一次性作業，等幾分鐘換得完整的語料非常划算。
 * 因此預設值給前者，匯入指令自己放寬。
 */
export interface RetryPolicy {
  /** 最多嘗試幾次，含第一次 */
  maxAttempts: number;
  /** 所有等待加總的上限。超過就不再等，直接失敗 */
  maxWaitMs: number;
}

/** 線上提問的預設：只吸收一兩次短暫的尖峰，不讓使用者枯等。 */
export const INTERACTIVE_RETRY: RetryPolicy = { maxAttempts: 3, maxWaitMs: 5_000 };

/** 批次匯入：限流時慢慢等，總比留下一份不完整的語料好。 */
export const BATCH_RETRY: RetryPolicy = { maxAttempts: 12, maxWaitMs: 15 * 60_000 };

interface Deps {
  env: Env;
  retry?: RetryPolicy;
  /** 供測試注入 */
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * 這個狀態碼值不值得再試一次。
 *
 * 429 是限流、5xx 是對方的暫時狀況，兩者重試有意義。
 * 401（金鑰錯）、400（請求有問題）重試只是把同一個錯誤再犯一遍，
 * 還會讓真正的原因被埋在一串重試紀錄底下。
 */
function isRetryable(status: number): boolean {
  return status === 429 || status >= 500;
}

/**
 * 這次該等多久。
 *
 * 優先聽對方的 Retry-After——限流端比我們清楚還要多久才會放行；
 * 沒有這個標頭時退回指數退避，並加上抖動避免多個批次同時重試又一起撞上。
 */
function waitFor(response: Response, attempt: number): number {
  const header = response.headers.get('retry-after');
  if (header) {
    const seconds = Number(header);
    if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
    const date = Date.parse(header);
    if (!Number.isNaN(date)) return Math.max(0, date - Date.now());
  }
  const base = Math.min(1000 * 2 ** (attempt - 1), 60_000);
  return base + Math.random() * 250;
}

export class VoyageEmbedding implements EmbeddingPort {
  readonly model: string;
  readonly dimensions = DEFAULT_DIMENSIONS;
  private readonly env: Env;
  private readonly retry: RetryPolicy;
  private readonly fetchImpl: typeof fetch;
  private readonly sleepImpl: (ms: number) => Promise<void>;

  constructor({ env, retry, fetchImpl, sleepImpl }: Deps) {
    this.env = env;
    this.model = env.HANDBOOK_EMBEDDING_MODEL ?? DEFAULT_MODEL;
    this.retry = retry ?? INTERACTIVE_RETRY;
    this.fetchImpl = fetchImpl ?? fetch;
    this.sleepImpl = sleepImpl ?? sleep;
  }

  async embed(texts: string[], kind: EmbeddingKind): Promise<Float32Array[]> {
    if (texts.length === 0) return [];
    try {
      const response = await this.request(texts, kind);

      const json = (await response.json()) as {
        data?: { embedding?: number[]; index?: number }[];
      };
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

  /** 送出請求，遇到限流或對方的暫時狀況時依額度重試。 */
  private async request(texts: string[], kind: EmbeddingKind): Promise<Response> {
    let waited = 0;

    for (let attempt = 1; ; attempt += 1) {
      const response = await this.fetchImpl(EMBEDDINGS_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.env.VOYAGE_API_KEY ?? ''}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: this.model,
          input: texts,
          // 內容與問句分別加上不同的前綴向量化，官方文件要求不得省略
          input_type: kind,
          output_dimension: this.dimensions,
        }),
        // 單次請求的等待上限。重試的總時間另由 retry.maxWaitMs 管
        signal: AbortSignal.timeout(this.env.HANDBOOK_TIMEOUT_MS),
      });

      if (response.ok) return response;

      const detail = await response.text().catch(() => '');
      const describe = () => `${response.status}${detail ? `：${detail.slice(0, 300)}` : ''}`;

      if (!isRetryable(response.status) || attempt >= this.retry.maxAttempts) {
        throw new Error(describe());
      }

      const wait = waitFor(response, attempt);
      /*
       * 超出額度就不等了。把錯誤如實往上拋，比讓呼叫端以為「還在跑」更好
       * ——線上提問的使用者看得到進度，批次匯入看得到失敗的那一批。
       */
      if (waited + wait > this.retry.maxWaitMs) {
        throw new Error(`${describe()}（已重試 ${attempt} 次，等待額度用盡）`);
      }

      waited += wait;
      await this.sleepImpl(wait);
    }
  }
}
