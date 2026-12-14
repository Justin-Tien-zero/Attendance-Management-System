import type { PrismaClient } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import { AppError } from '../../lib/app-error';
import type { Logger } from '../../lib/logger';
import { HandbookService } from './handbook.service';
import { AnswerError, type AnswerPort, type AnswerRequest, type EmbeddingPort } from './ports';
import { toBuffer } from './retrieve';

/**
 * 以假的 Port 與假的 Prisma 驗證組裝邏輯，不碰資料庫也不碰外部服務。
 * 真正打資料庫與路由的驗證在整合測試。
 */

const v = (...values: number[]) => Float32Array.from(values);

const silentLogger = {
  info: () => {},
  warn: () => {},
  error: () => {},
  debug: () => {},
} as unknown as Logger;

/** 兩個區塊：一個中文側充足，一個中文側單薄（事實只在英文側）。 */
const CHUNKS = [
  {
    position: 0,
    chapter: '人力資源政策篇',
    sectionEn: 'Leave Policy',
    sectionZh: '休假政策',
    contentEn: 'Sick leave beyond three days requires a medical certificate.',
    contentZh: '病假連續三天以上須檢附醫師證明。',
    embeddingEn: toBuffer(v(1, 0, 0)),
    embeddingZh: toBuffer(v(0, 1, 0)),
    zhThin: false,
  },
  {
    position: 1,
    chapter: '薪酬與福利篇',
    sectionEn: 'Income Tax',
    sectionZh: '所得稅',
    contentEn: 'Up to 250000：Nil；250001 to 500000：5%.',
    contentZh: '所得稅扣繳',
    embeddingEn: toBuffer(v(0, 0, 1)),
    embeddingZh: toBuffer(v(0, 0, 1)),
    zhThin: true,
  },
];

function fakePrisma(options: { active?: boolean } = {}): PrismaClient {
  const active = options.active ?? true;
  return {
    handbookCorpus: {
      findFirst: async () =>
        active
          ? { id: 'corpus-1', importedAt: new Date('2026-10-28T00:00:00Z'), chunkCount: 2 }
          : null,
    },
    handbookChunk: {
      findMany: async () => CHUNKS,
    },
  } as unknown as PrismaClient;
}

const embedding = (vector: Float32Array): EmbeddingPort => ({
  model: 'fake',
  dimensions: 3,
  embed: async () => [vector],
});

/** 記錄收到的脈絡，並回傳指定的結果。 */
function recordingAnswer(result: {
  grounded: boolean;
  answer: string;
  usedContextIndices: number[];
}) {
  const seen: AnswerRequest[] = [];
  const port: AnswerPort = {
    model: 'fake',
    answer: async (request) => {
      seen.push(request);
      return result;
    },
  };
  return { port, seen };
}

function serviceWith(
  ports: { embedding: EmbeddingPort; answer: AnswerPort } | null,
  prisma = fakePrisma(),
) {
  return new HandbookService({ prisma, logger: silentLogger, ports, topK: 5 });
}

describe('HandbookService.ask', () => {
  it('中文問句以中文作答，且脈絡包含中英兩側', async () => {
    // 比對中文向量：(0,1,0) 命中休假政策
    const { port, seen } = recordingAnswer({
      grounded: true,
      answer: '病假連續三天以上須檢附醫師證明。',
      usedContextIndices: [0],
    });
    const result = await serviceWith({ embedding: embedding(v(0, 1, 0)), answer: port }).ask(
      '病假要什麼證明？',
    );

    expect(result.locale).toBe('zh-TW');
    expect(seen[0].locale).toBe('zh-TW');
    expect(seen[0].context[0].contentEn).toContain('medical certificate');
    expect(seen[0].context[0].contentZh).toContain('醫師證明');
  });

  it('中文側單薄的區塊仍帶著英文原文進脈絡', async () => {
    /*
     * 這是雙語脈絡存在的理由：稅率只寫在英文側，若只送中文側，
     * 中文問句會拿到一塊沒有答案的內容——比檢索不到更難察覺。
     */
    const { port, seen } = recordingAnswer({
      grounded: true,
      answer: '25 萬以下免稅。',
      usedContextIndices: [0],
    });
    await serviceWith({ embedding: embedding(v(0, 0, 1)), answer: port }).ask('所得稅怎麼算？');

    expect(seen[0].context[0].sectionZh).toBe('所得稅');
    expect(seen[0].context[0].contentEn).toContain('250001 to 500000');
  });

  it('英文問句比對英文向量並以英文作答', async () => {
    const { port, seen } = recordingAnswer({
      grounded: true,
      answer: 'A medical certificate is required.',
      usedContextIndices: [0],
    });
    const result = await serviceWith({ embedding: embedding(v(1, 0, 0)), answer: port }).ask(
      'What proof is needed for sick leave?',
    );

    expect(result.locale).toBe('en');
    expect(seen[0].context[0].sectionEn).toBe('Leave Policy');
    expect(result.citations).toEqual([{ chapter: '人力資源政策篇', section: 'Leave Policy' }]);
  });

  it('日文問句以日文作答，來源章節名優先用中文原文標題', async () => {
    const { port, seen } = recordingAnswer({
      grounded: true,
      answer: '3日を超える病気休暇には医師の証明書が必要です。',
      usedContextIndices: [0],
    });
    // 含漢字也含假名：只看漢字會誤判為中文
    const result = await serviceWith({ embedding: embedding(v(1, 0, 0)), answer: port }).ask(
      '病気休暇にはどんな証明書が必要ですか？',
    );

    expect(result.locale).toBe('ja');
    expect(seen[0].locale).toBe('ja');
    // 日文沒有對應語料，脈絡仍是中英雙語原文
    expect(seen[0].context[0].contentEn).toContain('medical certificate');
    expect(seen[0].context[0].contentZh).toContain('醫師證明');
    expect(result.citations).toEqual([{ chapter: '人力資源政策篇', section: '休假政策' }]);
  });

  it('日文問句同時比對中英兩側，只在英文側相近的區塊也撈得到', async () => {
    /*
     * 問句向量 (1,0,0) 只與第二個區塊的英文側相近。若只比對中文側，兩個區塊
     * 皆為 0 分、依原順序取到第一個；兩側取較高者才會取到第二個。
     */
    const chunks = [
      { ...CHUNKS[0], embeddingZh: toBuffer(v(0, 1, 0)), embeddingEn: toBuffer(v(0, 1, 0)) },
      { ...CHUNKS[1], embeddingZh: toBuffer(v(0, 0, 1)), embeddingEn: toBuffer(v(1, 0, 0)) },
    ];
    const prisma = {
      handbookCorpus: {
        findFirst: async () => ({ id: 'corpus-1', importedAt: new Date(), chunkCount: 2 }),
      },
      handbookChunk: { findMany: async () => chunks },
    } as unknown as PrismaClient;
    const { port, seen } = recordingAnswer({
      grounded: true,
      answer: '…',
      usedContextIndices: [0],
    });
    const service = new HandbookService({
      prisma,
      logger: silentLogger,
      ports: { embedding: embedding(v(1, 0, 0)), answer: port },
      topK: 1,
    });

    await service.ask('所得税の税率は？');

    expect(seen[0].context).toHaveLength(1);
    expect(seen[0].context[0].sectionEn).toBe('Income Tax');
  });

  it('只標註實際被用於作答的區塊', async () => {
    // 檢索回兩個區塊，生成端只用了第二個
    const { port } = recordingAnswer({ grounded: true, answer: '…', usedContextIndices: [1] });
    const result = await serviceWith({ embedding: embedding(v(0, 1, 0)), answer: port }).ask(
      '稅率？',
    );

    expect(result.citations).toHaveLength(1);
    expect(result.citations[0].section).toBe('所得稅');
  });

  it('拒答時不附任何來源', async () => {
    // 即使生成端回報了段落編號，grounded 為 false 就不該暗示有依據
    const { port } = recordingAnswer({
      grounded: false,
      answer: '手冊中查不到此項規定，建議洽詢人資。',
      usedContextIndices: [0, 1],
    });
    const result = await serviceWith({ embedding: embedding(v(0, 1, 0)), answer: port }).ask(
      '可以帶寵物上班嗎？',
    );

    expect(result.grounded).toBe(false);
    expect(result.citations).toEqual([]);
  });

  it('超出範圍的段落編號被忽略', async () => {
    const { port } = recordingAnswer({ grounded: true, answer: '…', usedContextIndices: [9] });
    const result = await serviceWith({ embedding: embedding(v(0, 1, 0)), answer: port }).ask('？');

    expect(result.citations).toEqual([]);
  });

  it('尚無語料時回傳語料未就緒，不以空語料作答', async () => {
    const { port } = recordingAnswer({ grounded: true, answer: '…', usedContextIndices: [] });
    const service = serviceWith(
      { embedding: embedding(v(1, 0, 0)), answer: port },
      fakePrisma({ active: false }),
    );

    await expect(service.ask('病假規定？')).rejects.toMatchObject({
      code: 'handbook_corpus_not_ready',
    });
  });

  it('未設定供應商時回傳語料未就緒', async () => {
    await expect(serviceWith(null).ask('病假規定？')).rejects.toBeInstanceOf(AppError);
  });

  it('生成服務失敗時轉為問答暫時不可用', async () => {
    const failing: AnswerPort = {
      model: 'fake',
      answer: async () => {
        throw new AnswerError('連線逾時');
      },
    };
    const service = serviceWith({ embedding: embedding(v(0, 1, 0)), answer: failing });

    // 供應商的訊息只進日誌，回應只有錯誤代碼
    await expect(service.ask('病假規定？')).rejects.toMatchObject({
      code: 'handbook_service_unavailable',
      status: 503,
    });
  });
});

describe('HandbookService.status', () => {
  it('有啟用語料時回報匯入時間與區塊數', async () => {
    const { port } = recordingAnswer({ grounded: true, answer: '', usedContextIndices: [] });
    const status = await serviceWith({ embedding: embedding(v(1, 0, 0)), answer: port }).status();

    expect(status).toEqual({
      ready: true,
      corpus: { importedAt: '2026-10-28T00:00:00.000Z', chunkCount: 2 },
    });
  });

  it('未設定供應商時即使資料庫有語料也回報未就緒', async () => {
    // 對使用者而言答不了就是未就緒，不必區分是哪一端缺了設定
    expect(await serviceWith(null).status()).toEqual({ ready: false, corpus: null });
  });

  it('一般使用者拿不到未就緒的原因', async () => {
    /*
     * 原因會洩漏部署狀態（有沒有設金鑰、語料匯了沒），一般使用者既看不懂
     * 也處理不了。預設不附是刻意的，不是忘了傳參數。
     */
    const status = await serviceWith(null).status();
    expect(status).not.toHaveProperty('notReadyReason');
  });

  it('管理者看得出是供應商沒設定', async () => {
    const status = await serviceWith(null).status(true);
    expect(status.notReadyReason).toBe('provider_not_configured');
  });

  it('管理者看得出是語料沒匯入', async () => {
    // 供應商設好了但資料庫是空的——修法在本機的匯入指令，不在部署平台
    const { port } = recordingAnswer({ grounded: true, answer: '', usedContextIndices: [] });
    const service = serviceWith(
      { embedding: embedding(v(1, 0, 0)), answer: port },
      fakePrisma({ active: false }),
    );
    expect((await service.status(true)).notReadyReason).toBe('corpus_not_imported');
  });

  it('供應商與語料都缺時先回報供應商', async () => {
    // 沒有供應商時連語料有沒有都不重要，先補設定才有下一步
    const service = serviceWith(null, fakePrisma({ active: false }));
    expect((await service.status(true)).notReadyReason).toBe('provider_not_configured');
  });

  it('就緒時不附原因', async () => {
    const { port } = recordingAnswer({ grounded: true, answer: '', usedContextIndices: [] });
    const status = await serviceWith({ embedding: embedding(v(1, 0, 0)), answer: port }).status(
      true,
    );
    expect(status.notReadyReason).toBeUndefined();
  });
});
