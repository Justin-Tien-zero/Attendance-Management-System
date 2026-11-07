import { beforeEach, describe, expect, it } from 'vitest';
import { getTestPrisma, resetDatabase } from './db';

/**
 * 語料的資料庫層保護。
 *
 * 這兩條都不是程式邏輯守得住的：匯入是多步驟操作，兩個匯入同時進行時
 * 程式層的檢查會同時通過。放在資料庫才是真的防線。
 */
const prisma = getTestPrisma();

const corpus = (isActive: boolean) => ({
  chunkCount: 1,
  embeddingModel: 'test-model',
  dimensions: 4,
  isActive,
});

const chunk = (corpusId: string, position: number) => ({
  corpusId,
  position,
  chapter: '測試篇',
  sectionEn: 'Section',
  sectionZh: '小節',
  contentEn: 'content',
  contentZh: '內容',
  embeddingEn: Buffer.from(new Float32Array([1, 0, 0, 0]).buffer),
  embeddingZh: Buffer.from(new Float32Array([0, 1, 0, 0]).buffer),
});

describe('手冊語料的資料庫保護', () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it('同一時間只允許一個啟用中的版本', async () => {
    await prisma.handbookCorpus.create({ data: corpus(true) });
    // 併發匯入時，程式層的檢查會同時通過；這一條必須由資料庫擋下
    await expect(prisma.handbookCorpus.create({ data: corpus(true) })).rejects.toThrow();
  });

  it('允許存在多個未啟用的版本', async () => {
    await prisma.handbookCorpus.create({ data: corpus(false) });
    await prisma.handbookCorpus.create({ data: corpus(false) });
    expect(await prisma.handbookCorpus.count()).toBe(2);
  });

  it('同一版本內的區塊順序不得重複', async () => {
    const created = await prisma.handbookCorpus.create({ data: corpus(false) });
    await prisma.handbookChunk.create({ data: chunk(created.id, 0) });
    await expect(prisma.handbookChunk.create({ data: chunk(created.id, 0) })).rejects.toThrow();
  });

  it('刪除版本時連帶刪除其區塊', async () => {
    const created = await prisma.handbookCorpus.create({ data: corpus(false) });
    await prisma.handbookChunk.create({ data: chunk(created.id, 0) });
    await prisma.handbookCorpus.delete({ where: { id: created.id } });
    expect(await prisma.handbookChunk.count()).toBe(0);
  });
});
