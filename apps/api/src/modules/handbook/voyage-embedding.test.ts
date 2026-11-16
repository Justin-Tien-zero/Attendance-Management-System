import { describe, expect, it, vi } from 'vitest';
import type { Env } from '../../config/env';
import { createHandbookPorts } from './create-ports';
import { EmbeddingError } from './ports';
import { VoyageEmbedding } from './voyage-embedding';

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
