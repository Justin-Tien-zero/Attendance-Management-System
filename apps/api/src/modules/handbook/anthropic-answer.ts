import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
/*
 * 這個檔案用 zod v4 的進入點，專案其他地方仍是 v3。
 *
 * SDK 的 zodOutputFormat 要的是 v4 的型別形狀；zod 3.25 把 v4 API 放在 zod/v4
 * 子路徑，兩者可並存。schema 不跨模組邊界，所以差異止於本檔。
 */
import { z } from 'zod/v4';
import type { Env } from '../../config/env';
import { answerLanguageRule } from './answer-language';
import { AnswerError, type AnswerPort, type AnswerRequest, type AnswerResult } from './ports';

/**
 * 以 Claude 作答。
 *
 * 選它的理由是這個功能的成敗就在「手冊沒寫時會不會老實說不知道」——指令遵循
 * 比流暢度重要得多。手冊載有印度的稅務級距與法定給付，編造出來的答案看似合理，
 * 錯誤卻要到報稅或離職結算時才會暴露。
 *
 * 結構化輸出由 SDK 依 schema 驗證，不自己解析 JSON：手刻解析遇到模型多包一層
 * markdown 或少一個欄位就會丟出難解的錯誤，而那發生在使用者面前。
 */

const DEFAULT_MODEL = 'claude-opus-5-5';

/** 作答結果的 schema。SDK 會據此約束並驗證模型的輸出。 */
const answerSchema = z.object({
  grounded: z.boolean().describe('提供的手冊段落中是否找得到回答此問題的依據。找不到時為 false'),
  answer: z
    .string()
    .describe('以指定語言寫成的答案；grounded 為 false 時改為說明手冊中查不到並建議洽詢人資'),
  usedContextIndices: z
    .array(z.number().int())
    .describe('實際用於作答的段落編號；grounded 為 false 時為空陣列'),
});

export interface AnthropicAnswerDeps {
  env: Env;
  /** 供測試注入 */
  client?: Anthropic;
}

function buildPrompt(request: AnswerRequest): string {
  const blocks = request.context
    .map((c, i) =>
      [
        `[${i}] ${c.chapter} › ${c.sectionZh || c.sectionEn}`,
        c.contentEn && `EN: ${c.contentEn}`,
        c.contentZh && `ZH: ${c.contentZh}`,
      ]
        .filter(Boolean)
        .join('\n'),
    )
    .join('\n\n');

  return [
    '以下是從公司員工手冊中檢索到的段落，每段以 [編號] 標示。',
    '',
    blocks,
    '',
    `問題：${request.question}`,
    '',
    '作答規則：',
    '1. 只能依據上述段落作答。段落中沒有提到的事情，一律視為手冊未涵蓋。',
    '2. 不要用你自己的知識補充手冊沒有寫的內容。這份手冊載有特定地區的稅務與法定給付規定，以通則或他地規定作答會產生看似合理但實際錯誤的答案。',
    `3. ${answerLanguageRule(request.locale)}`,
    '4. 段落中找不到依據時，grounded 設為 false，answer 說明手冊中查不到此項規定並建議洽詢人資。',
    '5. 數字、金額、天數、年資條件必須與段落完全一致，不得換算或概括。',
  ].join('\n');
}

export class AnthropicAnswer implements AnswerPort {
  readonly model: string;
  private readonly env: Env;
  private readonly client: Anthropic;

  constructor({ env, client }: AnthropicAnswerDeps) {
    this.env = env;
    this.model = env.HANDBOOK_ANSWER_MODEL ?? DEFAULT_MODEL;
    this.client =
      client ??
      new Anthropic({
        apiKey: env.ANTHROPIC_API_KEY ?? '',
        // SDK 的逾時單位是毫秒
        timeout: env.HANDBOOK_TIMEOUT_MS,
        // 逾時由上層的錯誤代碼承接，不在這裡悄悄重試而讓使用者等更久
        maxRetries: 0,
      });
  }

  async answer(request: AnswerRequest): Promise<AnswerResult> {
    try {
      const response = await this.client.messages.parse({
        model: this.model,
        max_tokens: 4096,
        // 事實查詢不需要深度推理；效力等級明寫，不依賴各模型不同的預設值
        output_config: { effort: 'medium', format: zodOutputFormat(answerSchema) },
        messages: [{ role: 'user', content: buildPrompt(request) }],
      });

      /*
       * 安全分類器可能婉拒請求（HTTP 200、stop_reason 為 refusal）。
       * 手冊問答幾乎不可能觸發，但不檢查就會在 parsed_output 為 null 時
       * 丟出一個與真正原因無關的錯誤。
       */
      if (response.stop_reason === 'refusal') {
        throw new Error(`請求被安全分類器婉拒：${response.stop_details?.category ?? '未分類'}`);
      }

      const parsed = response.parsed_output;
      if (!parsed) throw new Error('回應未通過 schema 驗證');

      const indices = parsed.usedContextIndices.filter(
        (i) => Number.isInteger(i) && i >= 0 && i < request.context.length,
      );

      return {
        grounded: parsed.grounded,
        answer: parsed.answer,
        // 沒有依據就不該附來源——附上會讓使用者誤以為答案有出處
        usedContextIndices: parsed.grounded ? indices : [],
      };
    } catch (error) {
      if (error instanceof Anthropic.APIError) {
        throw new AnswerError(`Claude API ${error.status ?? ''}：${error.message}`, {
          cause: error,
        });
      }
      throw new AnswerError(error instanceof Error ? error.message : String(error), {
        cause: error,
      });
    }
  }
}
