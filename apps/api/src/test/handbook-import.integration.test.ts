import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { importCorpus, type ImportChunk } from '../modules/handbook/import-corpus';
import type { EmbeddingPort } from '../modules/handbook/ports';
import { toVector } from '../modules/handbook/retrieve';
import { closeTestPrisma, getTestPrisma, resetDatabase } from './db';

/**
 * 匯入的一致性。
 *
 * 重點不在成功路徑，而在失敗路徑：手冊問答在匯入期間必須持續可用，
 * 失敗後也不能留下半成品被當成語料。
 */
const prisma = getTestPrisma();

const chunk = (n: number): ImportChunk => ({
  chapter: '人力資源政策篇',
  section: { en: `Section ${n}`, zh: `小節 ${n}` },
  en: `English content ${n}`,
  zh: `中文內容 ${n}`,
  embed: { en: `embed en ${n}`, zh: `embed zh ${n}` },
  zhThin: n === 1,
});

/** 第 failAt 次呼叫時失敗（從 1 起算）；0 表示永不失敗。 */
function embedding(options: { failAt?: number; dimensions?: number } = {}): EmbeddingPort {
  const dimensions = options.dimensions ?? 4;
  let calls = 0;
  return {
    model: 'test-embedding',
    dimensions,
    embed: async (texts) => {
      calls += 1;
      if (options.failAt && calls >= options.failAt) throw new Error('嵌入服務不可達');
      return texts.map((_, i) => Float32Array.from({ length: dimensions }, (_, d) => i + d / 10));
    },
  };
}

async function seedActiveCorpus() {
  return prisma.handbookCorpus.create({
    data: { chunkCount: 1, embeddingModel: 'old-model', dimensions: 4, isActive: true },
  });
}

beforeEach(async () => {
  await resetDatabase(prisma);
});

afterAll(async () => {
  await closeTestPrisma();
});

describe('語料匯入', () => {
  it('首次匯入後啟用版本的區塊數等於輸入的區塊數', async () => {
    const chunks = [chunk(0), chunk(1), chunk(2)];
    const result = await importCorpus({ prisma, embedding: embedding(), chunks, batchSize: 2 });

    const active = await prisma.handbookCorpus.findFirstOrThrow({ where: { isActive: true } });
    expect(active.id).toBe(result.corpusId);
    expect(active.chunkCount).toBe(3);
    expect(await prisma.handbookChunk.count({ where: { corpusId: active.id } })).toBe(3);
  });

  it('記錄嵌入模型與維度，並保留 zhThin 標記', async () => {
    // 換模型後舊向量不可與新向量混用，這兩個欄位是日後唯一的判斷依據
    await importCorpus({ prisma, embedding: embedding(), chunks: [chunk(0), chunk(1)] });

    const active = await prisma.handbookCorpus.findFirstOrThrow({ where: { isActive: true } });
    expect(active.embeddingModel).toBe('test-embedding');
    expect(active.dimensions).toBe(4);

    const thin = await prisma.handbookChunk.findFirstOrThrow({
      where: { corpusId: active.id, position: 1 },
    });
    expect(thin.zhThin).toBe(true);
    expect(toVector(thin.embeddingEn)).toHaveLength(4);
  });

  it('批次切分不影響區塊順序', async () => {
    const chunks = [0, 1, 2, 3, 4].map(chunk);
    await importCorpus({ prisma, embedding: embedding(), chunks, batchSize: 2 });

    const rows = await prisma.handbookChunk.findMany({ orderBy: { position: 'asc' } });
    expect(rows.map((r) => r.sectionEn)).toEqual([
      'Section 0',
      'Section 1',
      'Section 2',
      'Section 3',
      'Section 4',
    ]);
  });

  it('匯入新版本後舊版本停用且其區塊不再被檢索', async () => {
    const old = await seedActiveCorpus();
    const result = await importCorpus({ prisma, embedding: embedding(), chunks: [chunk(0)] });

    expect(
      (await prisma.handbookCorpus.findUniqueOrThrow({ where: { id: old.id } })).isActive,
    ).toBe(false);
    expect(await prisma.handbookCorpus.count({ where: { isActive: true } })).toBe(1);
    expect((await prisma.handbookCorpus.findFirstOrThrow({ where: { isActive: true } })).id).toBe(
      result.corpusId,
    );
  });

  it('中途失敗時既有語料維持啟用，半成品不留下', async () => {
    const old = await seedActiveCorpus();
    const chunks = [0, 1, 2, 3].map(chunk);

    // 第二批向量化時失敗：第一批已寫入資料庫，必須連同版本一起消失
    await expect(
      importCorpus({ prisma, embedding: embedding({ failAt: 3 }), chunks, batchSize: 2 }),
    ).rejects.toThrow('嵌入服務不可達');

    const active = await prisma.handbookCorpus.findFirstOrThrow({ where: { isActive: true } });
    expect(active.id).toBe(old.id);
    expect(await prisma.handbookCorpus.count()).toBe(1);
    // 區塊隨版本一併刪除，不留孤兒
    expect(await prisma.handbookChunk.count()).toBe(0);
  });

  it('第一批就失敗時同樣不留下未啟用的版本', async () => {
    await expect(
      importCorpus({ prisma, embedding: embedding({ failAt: 1 }), chunks: [chunk(0)] }),
    ).rejects.toThrow();
    expect(await prisma.handbookCorpus.count()).toBe(0);
  });

  it('向量維度與宣告不符時拒絕匯入', async () => {
    // 換了模型卻沿用舊的維度設定，是最容易悄悄混入錯誤向量的途徑
    const mismatched: EmbeddingPort = {
      model: 'test-embedding',
      dimensions: 4,
      embed: async (texts) => texts.map(() => Float32Array.from([1, 2])),
    };

    await expect(
      importCorpus({ prisma, embedding: mismatched, chunks: [chunk(0)] }),
    ).rejects.toThrow(/維度/);
    expect(await prisma.handbookCorpus.count()).toBe(0);
  });

  it('沒有區塊時不建立版本', async () => {
    const old = await seedActiveCorpus();
    await expect(importCorpus({ prisma, embedding: embedding(), chunks: [] })).rejects.toThrow();
    expect(await prisma.handbookCorpus.count()).toBe(1);
    expect(
      (await prisma.handbookCorpus.findUniqueOrThrow({ where: { id: old.id } })).isActive,
    ).toBe(true);
  });
});
