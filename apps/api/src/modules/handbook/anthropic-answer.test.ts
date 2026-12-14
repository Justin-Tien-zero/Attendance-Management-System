import type Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it, vi } from 'vitest';
import type { Env } from '../../config/env';
import { AnthropicAnswer } from './anthropic-answer';
import { createHandbookPorts } from './create-ports';
import { OpenAiAnswer } from './openai-ports';
import { AnswerError } from './ports';

const env = (overrides: Partial<Env> = {}): Env =>
  ({
    HANDBOOK_PROVIDER: 'openai',
    HANDBOOK_ANSWER_PROVIDER: 'anthropic',
    OPENAI_API_KEY: 'sk-test',
    ANTHROPIC_API_KEY: 'sk-ant-test',
    HANDBOOK_EMBEDDING_MODEL: 'text-embedding-3-small',
    HANDBOOK_TIMEOUT_MS: 20_000,
    HANDBOOK_TOP_K: 5,
    ...overrides,
  }) as unknown as Env;

/** 只實作本檔用得到的部分，避免真的建立 SDK 連線。 */
const fakeClient = (response: unknown) =>
  ({ messages: { parse: vi.fn(async () => response) } }) as unknown as Anthropic;

const request = {
  question: '病假要什麼證明？',
  locale: 'zh-TW' as const,
  context: [
    {
      chapter: '人力資源政策篇',
      sectionEn: 'Leave Policy',
      sectionZh: '休假政策',
      contentEn: 'A medical certificate is required for three days or more.',
      contentZh: '三天以上需提供醫療證明。',
    },
  ],
};

describe('AnthropicAnswer', () => {
  it('回傳結構化的作答結果', async () => {
    const client = fakeClient({
      stop_reason: 'end_turn',
      parsed_output: { grounded: true, answer: '需提供醫療證明。', usedContextIndices: [0] },
    });
    const result = await new AnthropicAnswer({ env: env(), client }).answer(request);
    expect(result).toEqual({
      grounded: true,
      answer: '需提供醫療證明。',
      usedContextIndices: [0],
    });
  });

  it('未找到依據時清空來源索引', async () => {
    /*
     * 這是整個功能的核心：沒有依據就不該附上來源。
     * 附了會讓使用者以為答案有出處，而手冊載有稅務與法定給付規定。
     */
    const client = fakeClient({
      stop_reason: 'end_turn',
      parsed_output: { grounded: false, answer: '手冊中查不到。', usedContextIndices: [0] },
    });
    const result = await new AnthropicAnswer({ env: env(), client }).answer(request);
    expect(result.grounded).toBe(false);
    expect(result.usedContextIndices).toEqual([]);
  });

  it('剔除超出範圍的來源索引', async () => {
    const client = fakeClient({
      stop_reason: 'end_turn',
      parsed_output: { grounded: true, answer: 'ok', usedContextIndices: [0, 9, -1] },
    });
    const result = await new AnthropicAnswer({ env: env(), client }).answer(request);
    expect(result.usedContextIndices).toEqual([0]);
  });

  it('提示詞帶入中英兩側內容與指定的作答語言', async () => {
    // 部分區塊的中文側單薄，只送中文側會讓中文問句拿到沒有答案的內容
    const client = fakeClient({
      stop_reason: 'end_turn',
      parsed_output: { grounded: true, answer: 'ok', usedContextIndices: [0] },
    });
    await new AnthropicAnswer({ env: env(), client }).answer(request);

    const parse = client.messages.parse as unknown as {
      mock: { calls: [{ messages: { content: string }[] }][] };
    };
    const prompt = parse.mock.calls[0][0].messages[0].content;
    expect(prompt).toContain('A medical certificate is required');
    expect(prompt).toContain('三天以上需提供醫療證明。');
    expect(prompt).toContain('繁體中文');
  });

  it('英文問句要求以英文作答', async () => {
    const client = fakeClient({
      stop_reason: 'end_turn',
      parsed_output: { grounded: true, answer: 'ok', usedContextIndices: [0] },
    });
    await new AnthropicAnswer({ env: env(), client }).answer({ ...request, locale: 'en' });
    const parse = client.messages.parse as unknown as {
      mock: { calls: [{ messages: { content: string }[] }][] };
    };
    expect(parse.mock.calls[0][0].messages[0].content).toContain('English');
  });

  it('日文問句要求以日文作答，且不得以日本法規補充', async () => {
    const client = fakeClient({
      stop_reason: 'end_turn',
      parsed_output: { grounded: true, answer: 'ok', usedContextIndices: [0] },
    });
    await new AnthropicAnswer({ env: env(), client }).answer({ ...request, locale: 'ja' });
    const parse = client.messages.parse as unknown as {
      mock: { calls: [{ messages: { content: string }[] }][] };
    };
    const prompt = parse.mock.calls[0][0].messages[0].content;
    expect(prompt).toContain('答案必須使用日本語');
    expect(prompt).toContain('不得以日本的勞動法規或制度補充');
    expect(prompt).toContain('一律稱為「ハンドブック」');
  });

  it('schema 驗證失敗時轉為 AnswerError', async () => {
    // 手刻 JSON 解析會在這裡丟出難解的錯誤，而那發生在使用者面前
    const client = fakeClient({ stop_reason: 'end_turn', parsed_output: null });
    await expect(
      new AnthropicAnswer({ env: env(), client }).answer(request),
    ).rejects.toBeInstanceOf(AnswerError);
  });

  it('被安全分類器婉拒時回報原因而非 schema 錯誤', async () => {
    const client = fakeClient({
      stop_reason: 'refusal',
      stop_details: { category: 'cyber' },
      parsed_output: null,
    });
    await expect(new AnthropicAnswer({ env: env(), client }).answer(request)).rejects.toThrow(
      /婉拒|cyber/,
    );
  });

  it('API 失敗轉為 AnswerError 而非逸出', async () => {
    const client = {
      messages: {
        parse: vi.fn(async () => {
          throw new Error('connection refused');
        }),
      },
    } as unknown as Anthropic;
    await expect(
      new AnthropicAnswer({ env: env(), client }).answer(request),
    ).rejects.toBeInstanceOf(AnswerError);
  });
});

describe('作答供應商的選型', () => {
  it('預設採用 Claude', () => {
    expect(createHandbookPorts(env())?.answer).toBeInstanceOf(AnthropicAnswer);
  });

  it('可單獨把作答切換為 OpenAI，嵌入不受影響', () => {
    // 嵌入與作答是不同的工作，沒有理由綁在一起
    const ports = createHandbookPorts(env({ HANDBOOK_ANSWER_PROVIDER: 'openai' } as Partial<Env>));
    expect(ports?.answer).toBeInstanceOf(OpenAiAnswer);
  });
});
