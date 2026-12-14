import { describe, expect, it, vi } from 'vitest';
import type { Env } from '../../config/env';
import { createHandbookPorts } from './create-ports';
import { OpenAiAnswer, OpenAiEmbedding } from './openai-ports';
import { AnswerError, EmbeddingError } from './ports';

const env = (overrides: Partial<Env> = {}): Env =>
  ({
    HANDBOOK_PROVIDER: 'openai',
    HANDBOOK_ANSWER_PROVIDER: 'openai',
    OPENAI_API_KEY: 'sk-test',
    HANDBOOK_EMBEDDING_MODEL: 'text-embedding-3-small',
    HANDBOOK_ANSWER_MODEL: 'gpt-4o-mini',
    HANDBOOK_TIMEOUT_MS: 20_000,
    HANDBOOK_TOP_K: 5,
    ...overrides,
  }) as unknown as Env;

const ok = (body: unknown) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status: 200 })) as unknown as typeof fetch;

const request = {
  question: '病假要什麼證明？',
  locale: 'zh-TW' as const,
  context: [
    {
      chapter: '人力資源政策篇',
      sectionEn: 'Leave Policy',
      sectionZh: '休假政策',
      contentEn: 'A medical certificate is required.',
      contentZh: '需提供醫療證明。',
    },
  ],
};

describe('createHandbookPorts', () => {
  it('未啟用時回傳 null，不要求任何金鑰', () => {
    // 問答是附加功能，未設定時系統照常運作
    expect(createHandbookPorts(env({ HANDBOOK_PROVIDER: 'none' } as Partial<Env>))).toBeNull();
  });

  it('啟用時建立嵌入服務；作答的供應商由另一個變數決定', () => {
    // 作答預設走 Claude，嵌入與作答的選型已拆開——見 anthropic-answer.test.ts
    const ports = createHandbookPorts(env({ HANDBOOK_ANSWER_PROVIDER: 'openai' } as Partial<Env>));
    expect(ports?.embedding).toBeInstanceOf(OpenAiEmbedding);
    expect(ports?.answer).toBeInstanceOf(OpenAiAnswer);
  });
});

describe('OpenAiEmbedding', () => {
  it('依 index 歸位，不信任回應的順序', async () => {
    /*
     * 回應不保證依輸入順序。若直接按陣列順序取用，整批語料的向量會對到錯的內容——
     * 那種錯誤在檢索結果裡只表現為「答得怪怪的」，極難追查。
     */
    const fetchImpl = ok({
      data: [
        { index: 1, embedding: [0, 1] },
        { index: 0, embedding: [1, 0] },
      ],
    });
    const vectors = await new OpenAiEmbedding({ env: env(), fetchImpl }).embed(
      ['a', 'b'],
      'document',
    );
    expect(Array.from(vectors[0])).toEqual([1, 0]);
    expect(Array.from(vectors[1])).toEqual([0, 1]);
  });

  it('回傳數量與輸入不符時視為失敗', async () => {
    const fetchImpl = ok({ data: [{ index: 0, embedding: [1, 0] }] });
    await expect(
      new OpenAiEmbedding({ env: env(), fetchImpl }).embed(['a', 'b'], 'document'),
    ).rejects.toBeInstanceOf(EmbeddingError);
  });

  it('非 2xx 轉為 EmbeddingError 並保留訊息', async () => {
    const fetchImpl = vi.fn(
      async () => new Response('{"error":{"message":"invalid key"}}', { status: 401 }),
    ) as unknown as typeof fetch;
    await expect(
      new OpenAiEmbedding({ env: env(), fetchImpl }).embed(['a'], 'document'),
    ).rejects.toThrow(/401|invalid key/);
  });

  it('空輸入不呼叫外部服務', async () => {
    const fetchImpl = ok({ data: [] });
    expect(await new OpenAiEmbedding({ env: env(), fetchImpl }).embed([], 'document')).toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('OpenAiAnswer', () => {
  const reply = (payload: unknown) =>
    ok({ choices: [{ message: { content: JSON.stringify(payload) } }] });

  it('解析結構化的作答結果', async () => {
    const fetchImpl = reply({
      grounded: true,
      answer: '需提供醫療證明。',
      usedContextIndices: [0],
    });
    const result = await new OpenAiAnswer({ env: env(), fetchImpl }).answer(request);
    expect(result).toEqual({
      grounded: true,
      answer: '需提供醫療證明。',
      usedContextIndices: [0],
    });
  });

  it('未找到依據時清空來源索引', async () => {
    // 沒有依據卻附上來源，會讓使用者誤以為答案有出處
    const fetchImpl = reply({ grounded: false, answer: '手冊中查不到。', usedContextIndices: [0] });
    const result = await new OpenAiAnswer({ env: env(), fetchImpl }).answer(request);
    expect(result.grounded).toBe(false);
    expect(result.usedContextIndices).toEqual([]);
  });

  it('剔除超出範圍的來源索引', async () => {
    const fetchImpl = reply({ grounded: true, answer: 'ok', usedContextIndices: [0, 7, -1] });
    const result = await new OpenAiAnswer({ env: env(), fetchImpl }).answer(request);
    expect(result.usedContextIndices).toEqual([0]);
  });

  it('提示詞同時帶入中英兩側內容', async () => {
    /*
     * 部分區塊的中文側單薄（數值表格缺中譯）。只送中文側，
     * 中文問句會拿到一塊沒有答案的內容。
     */
    const fetchImpl = reply({ grounded: true, answer: 'ok', usedContextIndices: [0] });
    await new OpenAiAnswer({ env: env(), fetchImpl }).answer(request);
    const body = JSON.parse(
      (fetchImpl as unknown as { mock: { calls: [string, { body: string }][] } }).mock.calls[0][1]
        .body,
    ) as { messages: { content: string }[] };
    expect(body.messages[0].content).toContain('A medical certificate is required.');
    expect(body.messages[0].content).toContain('需提供醫療證明。');
  });

  it('日文問句要求以日文作答，且不得以日本法規補充', async () => {
    const fetchImpl = reply({ grounded: true, answer: 'ok', usedContextIndices: [0] });
    await new OpenAiAnswer({ env: env(), fetchImpl }).answer({ ...request, locale: 'ja' });
    const body = JSON.parse(
      (fetchImpl as unknown as { mock: { calls: [string, { body: string }][] } }).mock.calls[0][1]
        .body,
    ) as { messages: { content: string }[] };
    expect(body.messages[0].content).toContain('答案必須使用日本語');
    expect(body.messages[0].content).toContain('不得以日本的勞動法規或制度補充');
  });

  it('結構不符預期時轉為 AnswerError', async () => {
    const fetchImpl = reply({ answer: '缺少 grounded 欄位' });
    await expect(
      new OpenAiAnswer({ env: env(), fetchImpl }).answer(request),
    ).rejects.toBeInstanceOf(AnswerError);
  });

  it('逾時轉為 AnswerError 而非逸出', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    }) as unknown as typeof fetch;
    await expect(
      new OpenAiAnswer({ env: env(), fetchImpl }).answer(request),
    ).rejects.toBeInstanceOf(AnswerError);
  });
});
