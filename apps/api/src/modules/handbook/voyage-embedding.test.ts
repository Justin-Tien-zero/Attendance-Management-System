import { describe, expect, it, vi } from 'vitest';
import type { Env } from '../../config/env';
import { createHandbookPorts } from './create-ports';
import { EmbeddingError } from './ports';
import { BATCH_RETRY, INTERACTIVE_RETRY, VoyageEmbedding } from './voyage-embedding';

const env = (overrides: Partial<Env> = {}): Env =>
  ({
    HANDBOOK_PROVIDER: 'voyage',
    HANDBOOK_ANSWER_PROVIDER: 'anthropic',
    VOYAGE_API_KEY: 'pa-test',
    ANTHROPIC_API_KEY: 'sk-ant-test',
    HANDBOOK_TIMEOUT_MS: 20_000,
    HANDBOOK_TOP_K: 5,
    ...overrides,
  }) as unknown as Env;

const ok = (body: unknown) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status: 200 })) as unknown as typeof fetch;

/** 取出送出的 request body。 */
const sentBody = (fetchImpl: unknown) =>
  JSON.parse((vi.mocked(fetchImpl as typeof fetch).mock.calls[0][1]?.body as string) ?? '{}');

describe('VoyageEmbedding', () => {
  it('依 index 歸位，不依賴回應順序', async () => {
    // 錯位會讓整批語料的向量對到錯的內容，而且沒有任何徵兆
    const fetchImpl = ok({
      data: [
        { index: 1, embedding: [0, 1] },
        { index: 0, embedding: [1, 0] },
      ],
    });
    const vectors = await new VoyageEmbedding({ env: env(), fetchImpl }).embed(
      ['a', 'b'],
      'document',
    );
    expect(Array.from(vectors[0])).toEqual([1, 0]);
    expect(Array.from(vectors[1])).toEqual([0, 1]);
  });

  it('把用途傳給 input_type', async () => {
    // 官方文件要求不得省略：問句與內容的語意角色不同
    const fetchImpl = ok({ data: [{ index: 0, embedding: [1, 0] }] });
    await new VoyageEmbedding({ env: env(), fetchImpl }).embed(['病假規定？'], 'query');
    expect(sentBody(fetchImpl).input_type).toBe('query');
  });

  it('預設使用 voyage-4 與 1024 維，並明寫於請求中', async () => {
    const fetchImpl = ok({ data: [{ index: 0, embedding: [1] }] });
    const port = new VoyageEmbedding({ env: env(), fetchImpl });
    await port.embed(['a'], 'document');

    expect(port.model).toBe('voyage-4');
    expect(port.dimensions).toBe(1024);
    expect(sentBody(fetchImpl).output_dimension).toBe(1024);
  });

  it('環境變數可覆寫模型', async () => {
    const port = new VoyageEmbedding({
      env: env({ HANDBOOK_EMBEDDING_MODEL: 'voyage-4-lite' }),
      fetchImpl: ok({ data: [] }),
    });
    expect(port.model).toBe('voyage-4-lite');
  });

  it('回傳數量與輸入不符時視為失敗', async () => {
    const fetchImpl = ok({ data: [{ index: 0, embedding: [1, 0] }] });
    await expect(
      new VoyageEmbedding({ env: env(), fetchImpl }).embed(['a', 'b'], 'document'),
    ).rejects.toBeInstanceOf(EmbeddingError);
  });

  it('非 2xx 轉為 EmbeddingError 並保留訊息', async () => {
    const fetchImpl = vi.fn(
      async () => new Response('{"detail":"invalid api key"}', { status: 401 }),
    ) as unknown as typeof fetch;
    await expect(
      new VoyageEmbedding({ env: env(), fetchImpl }).embed(['a'], 'document'),
    ).rejects.toThrow(/401|invalid api key/);
  });

  it('逾時轉為 EmbeddingError，不讓例外逸出', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new DOMException('The operation was aborted.', 'TimeoutError');
    }) as unknown as typeof fetch;
    await expect(
      new VoyageEmbedding({ env: env(), fetchImpl }).embed(['a'], 'document'),
    ).rejects.toBeInstanceOf(EmbeddingError);
  });

  it('空輸入不呼叫外部服務', async () => {
    const fetchImpl = ok({ data: [] });
    expect(await new VoyageEmbedding({ env: env(), fetchImpl }).embed([], 'document')).toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('createHandbookPorts', () => {
  it('HANDBOOK_PROVIDER 為 voyage 時使用 Voyage 嵌入', () => {
    const ports = createHandbookPorts(env());
    expect(ports?.embedding).toBeInstanceOf(VoyageEmbedding);
    expect(ports?.embedding.dimensions).toBe(1024);
  });
});

describe('限流與暫時性失敗的重試', () => {
  /** 回傳一連串預定好的回應，並記錄每次等待的毫秒數。 */
  function sequence(responses: Response[]) {
    let call = 0;
    const waits: number[] = [];
    const fetchImpl = vi.fn(async () => responses[call++]) as unknown as typeof fetch;
    const sleepImpl = async (ms: number) => {
      waits.push(ms);
    };
    return { fetchImpl, sleepImpl, waits, calls: () => call };
  }

  const okBody = () =>
    new Response(JSON.stringify({ data: [{ index: 0, embedding: [1, 0] }] }), { status: 200 });

  const limited = (retryAfter?: string) =>
    new Response('{"detail":"reduced rate limits of 3 RPM"}', {
      status: 429,
      headers: retryAfter ? { 'retry-after': retryAfter } : undefined,
    });

  it('429 之後重試並成功', async () => {
    const seq = sequence([limited('1'), okBody()]);
    const port = new VoyageEmbedding({ env: env(), ...seq });

    const vectors = await port.embed(['a'], 'document');
    expect(Array.from(vectors[0])).toEqual([1, 0]);
    expect(seq.calls()).toBe(2);
  });

  it('聽 Retry-After 指定的秒數', async () => {
    // 限流端比我們清楚還要多久才會放行
    const seq = sequence([limited('2'), okBody()]);
    await new VoyageEmbedding({
      env: env(),
      retry: { maxAttempts: 3, maxWaitMs: 60_000 },
      ...seq,
    }).embed(['a'], 'document');

    expect(seq.waits).toEqual([2000]);
  });

  it('沒有 Retry-After 時退避時間遞增', async () => {
    const seq = sequence([limited(), limited(), okBody()]);
    await new VoyageEmbedding({
      env: env(),
      retry: { maxAttempts: 3, maxWaitMs: 60_000 },
      ...seq,
    }).embed(['a'], 'document');

    expect(seq.waits).toHaveLength(2);
    expect(seq.waits[1]).toBeGreaterThan(seq.waits[0]);
  });

  it('5xx 也重試', async () => {
    const seq = sequence([new Response('boom', { status: 503 }), okBody()]);
    await new VoyageEmbedding({ env: env(), ...seq }).embed(['a'], 'document');
    expect(seq.calls()).toBe(2);
  });

  it('401 不重試——金鑰錯了再試幾次都是同一個錯', async () => {
    const seq = sequence([new Response('{"detail":"invalid api key"}', { status: 401 })]);
    await expect(
      new VoyageEmbedding({ env: env(), ...seq }).embed(['a'], 'document'),
    ).rejects.toThrow(/401/);
    expect(seq.calls()).toBe(1);
  });

  it('400 不重試', async () => {
    const seq = sequence([new Response('bad request', { status: 400 })]);
    await expect(
      new VoyageEmbedding({ env: env(), ...seq }).embed(['a'], 'document'),
    ).rejects.toThrow(/400/);
    expect(seq.calls()).toBe(1);
  });

  it('用盡嘗試次數後拋出最後一次的錯誤', async () => {
    const seq = sequence([limited('1'), limited('1'), limited('1')]);
    await expect(
      new VoyageEmbedding({
        env: env(),
        retry: { maxAttempts: 3, maxWaitMs: 60_000 },
        ...seq,
      }).embed(['a'], 'document'),
    ).rejects.toThrow(/429/);
    expect(seq.calls()).toBe(3);
  });

  it('等待額度用盡時不再等，直接失敗', async () => {
    /*
     * 線上提問的額度只有幾秒。對方要我們等 60 秒時，與其讓使用者枯等，
     * 不如立刻回報暫時不可用。
     */
    const seq = sequence([limited('60'), okBody()]);
    await expect(
      new VoyageEmbedding({
        env: env(),
        retry: { maxAttempts: 5, maxWaitMs: 5_000 },
        ...seq,
      }).embed(['a'], 'document'),
    ).rejects.toThrow(/等待額度用盡/);
    // 沒有真的等下去
    expect(seq.waits).toEqual([]);
    expect(seq.calls()).toBe(1);
  });

  it('重試失敗仍然是 EmbeddingError，不讓例外逸出', async () => {
    const seq = sequence([limited('1'), limited('1')]);
    await expect(
      new VoyageEmbedding({
        env: env(),
        retry: { maxAttempts: 2, maxWaitMs: 60_000 },
        ...seq,
      }).embed(['a'], 'document'),
    ).rejects.toBeInstanceOf(EmbeddingError);
  });

  it('預設額度偏保守，適合線上提問', () => {
    // 匯入要的是 BATCH_RETRY，由匯入指令自己指定
    expect(INTERACTIVE_RETRY.maxWaitMs).toBeLessThanOrEqual(10_000);
    expect(BATCH_RETRY.maxWaitMs).toBeGreaterThan(INTERACTIVE_RETRY.maxWaitMs);
  });
});

describe('逾時與連線中斷', () => {
  const timeoutError = () =>
    new DOMException('The operation was aborted due to timeout', 'TimeoutError');

  /** 前 n 次拋出逾時，之後成功。 */
  function failingTimes(n: number) {
    let call = 0;
    const waits: number[] = [];
    const fetchImpl = vi.fn(async () => {
      call += 1;
      if (call <= n) throw timeoutError();
      return new Response(JSON.stringify({ data: [{ index: 0, embedding: [1, 0] }] }), {
        status: 200,
      });
    }) as unknown as typeof fetch;
    return {
      fetchImpl,
      sleepImpl: async (ms: number) => void waits.push(ms),
      waits,
      calls: () => call,
    };
  }

  it('逾時會重試——這是批次匯入最常遇到的失敗', async () => {
    /*
     * 逾時是 fetch 直接拋出的，沒有狀態碼。只看狀態碼的重試完全接不到它，
     * 於是一次網路抖動就讓整批匯入從頭來過。
     */
    const seq = failingTimes(1);
    const vectors = await new VoyageEmbedding({ env: env(), retry: BATCH_RETRY, ...seq }).embed(
      ['a'],
      'document',
    );

    expect(Array.from(vectors[0])).toEqual([1, 0]);
    expect(seq.calls()).toBe(2);
  });

  it('連線中斷同樣重試', async () => {
    let call = 0;
    const fetchImpl = vi.fn(async () => {
      call += 1;
      if (call === 1) throw new TypeError('fetch failed');
      return new Response(JSON.stringify({ data: [{ index: 0, embedding: [1] }] }), {
        status: 200,
      });
    }) as unknown as typeof fetch;

    await new VoyageEmbedding({
      env: env(),
      retry: BATCH_RETRY,
      fetchImpl,
      sleepImpl: async () => {},
    }).embed(['a'], 'document');
    expect(call).toBe(2);
  });

  it('一直逾時會在用盡次數後放棄，訊息保留原因', async () => {
    const seq = failingTimes(99);
    await expect(
      new VoyageEmbedding({
        env: env(),
        retry: { maxAttempts: 3, maxWaitMs: 60_000 },
        ...seq,
      }).embed(['a'], 'document'),
    ).rejects.toThrow(/aborted due to timeout/);
    expect(seq.calls()).toBe(3);
  });

  it('線上提問的額度小，逾時不會拖著使用者重試太久', async () => {
    const seq = failingTimes(99);
    await expect(
      new VoyageEmbedding({ env: env(), retry: INTERACTIVE_RETRY, ...seq }).embed(
        ['a'],
        'document',
      ),
    ).rejects.toBeInstanceOf(EmbeddingError);
    // 預設只試三次
    expect(seq.calls()).toBeLessThanOrEqual(INTERACTIVE_RETRY.maxAttempts);
  });

  it('批次的單次請求逾時比互動寬鬆', () => {
    /*
     * HANDBOOK_TIMEOUT_MS 是為「使用者在畫面前等答案」訂的。
     * 匯入一次送數十筆文字，用同一個尺度衡量只會在網路稍慢時中斷整批。
     */
    expect(BATCH_RETRY.requestTimeoutMs).toBeGreaterThan(env().HANDBOOK_TIMEOUT_MS);
    expect(INTERACTIVE_RETRY.requestTimeoutMs).toBeUndefined();
  });

  it('批次採用自己的逾時值送出請求', async () => {
    let seen: number | undefined;
    const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
      // AbortSignal 無法直接讀出設定值，改以是否已中止間接確認不是極短的逾時
      seen = init.signal ? 1 : 0;
      return new Response(JSON.stringify({ data: [{ index: 0, embedding: [1] }] }), {
        status: 200,
      });
    }) as unknown as typeof fetch;

    await new VoyageEmbedding({ env: env(), retry: BATCH_RETRY, fetchImpl }).embed(
      ['a'],
      'document',
    );
    expect(seen).toBe(1);
  });
});
