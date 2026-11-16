import type { PrismaClient } from '@prisma/client';
import type { EmbeddingPort } from './ports';
import { toBuffer } from './retrieve';

/**
 * 把切塊產物匯入為一個新的語料版本。
 *
 * 匯入是「新版本取代舊版本」而非就地更新：全部區塊都寫好、向量都拿到了，
 * 才在一個交易裡把啟用標記換過去。中途失敗時舊版本原封不動，使用者感覺不到
 * 有人正在匯入——這正是手冊問答不該為了更新而暫時停用的理由。
 */

/** 切塊產物中匯入所需要的欄位。多餘的欄位（token 數、回溯索引）不入庫。 */
export interface ImportChunk {
  chapter: string;
  section: { en: string; zh: string };
  en: string;
  zh: string;
  /** 實際送去做向量的文字，已織入章節脈絡 */
  embed: { en: string; zh: string };
  zhThin?: boolean;
}

export interface ImportResult {
  corpusId: string;
  chunkCount: number;
  embeddingModel: string;
  dimensions: number;
}

export interface ImportCorpusDeps {
  prisma: PrismaClient;
  embedding: EmbeddingPort;
  chunks: ImportChunk[];
  /** 每次送交嵌入服務的區塊數。預設值在單次請求大小與往返次數之間取平衡 */
  batchSize?: number;
  onProgress?: (done: number, total: number) => void;
}

const DEFAULT_BATCH_SIZE = 32;

export async function importCorpus({
  prisma,
  embedding,
  chunks,
  batchSize = DEFAULT_BATCH_SIZE,
  onProgress,
}: ImportCorpusDeps): Promise<ImportResult> {
  // 空語料不該成為一個版本：啟用它等於讓問答對所有問題都拒答
  if (chunks.length === 0) throw new Error('沒有可匯入的區塊');

  const corpus = await prisma.handbookCorpus.create({
    data: {
      chunkCount: chunks.length,
      embeddingModel: embedding.model,
      dimensions: embedding.dimensions,
      // 先建立為未啟用：這一版在全部寫完之前都不該被任何一次提問看到
      isActive: false,
    },
  });

  try {
    for (let offset = 0; offset < chunks.length; offset += batchSize) {
      const batch = chunks.slice(offset, offset + batchSize);
      /*
       * 兩種語言分開送。合併成一批雖然少一次往返，但回應錯位時
       * 英文向量會對到中文內容，而那種錯誤不會有任何徵兆。
       */
      const [enVectors, zhVectors] = await Promise.all([
        embedding.embed(
          batch.map((c) => c.embed.en),
          'document',
        ),
        embedding.embed(
          batch.map((c) => c.embed.zh),
          'document',
        ),
      ]);

      await prisma.handbookChunk.createMany({
        data: batch.map((chunk, index) => {
          const en = enVectors[index];
          const zh = zhVectors[index];
          if (!en || !zh) throw new Error(`第 ${offset + index} 個區塊沒有取得向量`);
          assertDimensions(en, embedding.dimensions, offset + index, 'en');
          assertDimensions(zh, embedding.dimensions, offset + index, 'zh');

          return {
            corpusId: corpus.id,
            position: offset + index,
            chapter: chunk.chapter,
            sectionEn: chunk.section.en,
            sectionZh: chunk.section.zh,
            contentEn: chunk.en,
            contentZh: chunk.zh,
            embeddingEn: toBuffer(en),
            embeddingZh: toBuffer(zh),
            zhThin: chunk.zhThin ?? false,
          };
        }),
      });

      onProgress?.(Math.min(offset + batch.length, chunks.length), chunks.length);
    }

    await prisma.$transaction([
      /*
       * 先停用舊版本再啟用新版本。資料庫上的唯一索引只允許一個啟用中的版本，
       * 而 Postgres 逐述句檢查唯一性，順序顛倒會在交易內就被擋下。
       */
      prisma.handbookCorpus.updateMany({
        where: { isActive: true },
        data: { isActive: false },
      }),
      prisma.handbookCorpus.update({ where: { id: corpus.id }, data: { isActive: true } }),
    ]);
  } catch (error) {
    /*
     * 半成品的版本留著只會讓下一次匯入看到一堆未啟用的殘骸，
     * 而它從未被啟用過，刪掉不影響任何正在服務的語料。
     */
    await prisma.handbookCorpus.delete({ where: { id: corpus.id } }).catch(() => {});
    throw error;
  }

  return {
    corpusId: corpus.id,
    chunkCount: chunks.length,
    embeddingModel: embedding.model,
    dimensions: embedding.dimensions,
  };
}

function assertDimensions(
  vector: Float32Array,
  expected: number,
  position: number,
  side: 'en' | 'zh',
): void {
  if (vector.length !== expected) {
    throw new Error(
      `第 ${position} 個區塊的 ${side} 向量維度為 ${vector.length}，與宣告的 ${expected} 不符`,
    );
  }
}
