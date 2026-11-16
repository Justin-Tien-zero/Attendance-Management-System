import type { Env } from '../../config/env';
import { assertNever } from '../../lib/exhaustive';
import { AnthropicAnswer } from './anthropic-answer';
import { OpenAiAnswer, OpenAiEmbedding } from './openai-ports';
import { VoyageEmbedding } from './voyage-embedding';
import type { AnswerPort, EmbeddingPort } from './ports';

export interface HandbookPorts {
  embedding: EmbeddingPort;
  answer: AnswerPort;
}

/** 作答的供應商與嵌入分開選型——兩者是不同的工作，沒有理由綁在一起。 */
function createAnswer(env: Env): AnswerPort {
  switch (env.HANDBOOK_ANSWER_PROVIDER) {
    case 'anthropic':
      return new AnthropicAnswer({ env });
    case 'openai':
      return new OpenAiAnswer({ env });
    default:
      return assertNever(env.HANDBOOK_ANSWER_PROVIDER);
  }
}

/**
 * 依設定建立問答所需的服務。
 *
 * 回傳 null 表示未啟用——問答是附加功能，未設定時系統照常運作，
 * 只有問答端點回報語料未就緒。必要設定的缺漏已在 env.ts 的啟動驗證擋下。
 */
export function createHandbookPorts(env: Env): HandbookPorts | null {
  switch (env.HANDBOOK_PROVIDER) {
    case 'none':
      return null;
    case 'voyage':
      return { embedding: new VoyageEmbedding({ env }), answer: createAnswer(env) };
    case 'openai':
      return { embedding: new OpenAiEmbedding({ env }), answer: createAnswer(env) };
    default:
      // 新增供應商時漏改這裡會在 typecheck 失敗，而不是執行期才發現
      return assertNever(env.HANDBOOK_PROVIDER);
  }
}
