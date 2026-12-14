import type { PrismaClient } from '@prisma/client';
import {
  ErrorCode,
  HandbookNotReadyReason,
  detectQuestionLanguage,
  type HandbookAnswer,
  type HandbookCitation,
  type HandbookStatus,
  type Locale,
} from '@ams/shared';
import { AppError } from '../../lib/app-error';
import type { Logger } from '../../lib/logger';
import { AnswerError, EmbeddingError, type AnswerContext } from './ports';
import type { HandbookPorts } from './create-ports';
import { assertNever } from '../../lib/exhaustive';
import { corpusSidesFor, rankByBestCosine, toVector, type MultiVectorCandidate } from './retrieve';

/**
 * 手冊問答。
 *
 * 流程是：判語言 → 問句向量化 → 比對同語言的向量 → 把命中區塊的**雙語**內容
 * 送交生成 → 依生成端回報的實際使用段落標註來源。
 */

/** 載入記憶體的語料區塊。 */
interface LoadedChunk {
  chapter: string;
  sectionEn: string;
  sectionZh: string;
  contentEn: string;
  contentZh: string;
  embeddingEn: Float32Array;
  embeddingZh: Float32Array;
}

interface LoadedCorpus {
  id: string;
  importedAt: Date;
  chunkCount: number;
  chunks: LoadedChunk[];
}

export interface HandbookServiceDeps {
  prisma: PrismaClient;
  logger: Logger;
  ports: HandbookPorts | null;
  topK: number;
}

export class HandbookService {
  private readonly deps: HandbookServiceDeps;
  /**
   * 已載入的語料。
   *
   * 1.5 MB 的資料每次提問都從資料庫撈回來是白費的往返，但快取也不能永遠不過期
   * ——匯入新版本後舊程序仍在跑。因此每次提問先查一次啟用版本的 id（一筆、只取
   * 必要欄位），id 變了才重新載入區塊。
   */
  private cache: LoadedCorpus | null = null;
  private loading: Promise<LoadedCorpus | null> | null = null;

  constructor(deps: HandbookServiceDeps) {
    this.deps = deps;
  }

  /**
   * 語料版本資訊。供前端顯示問答依據的是哪一次匯入。
   *
   * @param includeReason 未就緒時是否附上原因。僅管理者為 true——
   *   原因會洩漏部署狀態，而一般使用者既看不懂也處理不了。
   */
  async status(includeReason = false): Promise<HandbookStatus> {
    const corpus = await this.deps.prisma.handbookCorpus.findFirst({
      where: { isActive: true },
      select: { importedAt: true, chunkCount: true },
    });

    /*
     * 設定未啟用時即使資料庫裡有語料也答不了，對使用者而言同樣是「未就緒」。
     * 但兩者的修法完全不同：一個要去部署平台補環境變數，一個要在本機跑匯入指令，
     * 所以管理者拿得到原因。先判供應商——沒有供應商時連語料有沒有都不重要。
     */
    if (!this.deps.ports) {
      return notReady(includeReason, HandbookNotReadyReason.PROVIDER_NOT_CONFIGURED);
    }
    if (!corpus) {
      return notReady(includeReason, HandbookNotReadyReason.CORPUS_NOT_IMPORTED);
    }

    return {
      ready: true,
      corpus: { importedAt: corpus.importedAt.toISOString(), chunkCount: corpus.chunkCount },
    };
  }

  async ask(question: string): Promise<HandbookAnswer> {
    const locale = detectQuestionLanguage(question);
    const ports = this.deps.ports;
    if (!ports) throw new AppError(ErrorCode.HANDBOOK_CORPUS_NOT_READY);

    const corpus = await this.loadActiveCorpus();
    // 空語料不作答：沒有依據卻回答，正是這個功能最該避免的事
    if (!corpus || corpus.chunks.length === 0) {
      throw new AppError(ErrorCode.HANDBOOK_CORPUS_NOT_READY);
    }

    const queryVector = await this.embedQuestion(ports, question);
    const ranked = rankByBestCosine(
      queryVector,
      candidatesFor(corpus.chunks, locale),
      this.deps.topK,
    );

    /*
     * 送進生成的脈絡一律是雙語。部分區塊的事實只存在於英文側（切塊時標為 zhThin），
     * 只送中文側會讓中文問句得到一塊沒有答案的內容——那比檢索不到更難察覺。
     */
    const context: AnswerContext[] = ranked.map(({ value }) => ({
      chapter: value.chapter,
      sectionEn: value.sectionEn,
      sectionZh: value.sectionZh,
      contentEn: value.contentEn,
      contentZh: value.contentZh,
    }));

    const result = await this.generate(ports, { question, locale, context });

    return {
      locale,
      grounded: result.grounded,
      answer: result.answer,
      citations: result.grounded ? citationsFor(ranked, result.usedContextIndices, locale) : [],
    };
  }

  private async embedQuestion(ports: HandbookPorts, question: string): Promise<Float32Array> {
    try {
      // 問句用 query：與匯入語料時的 document 是不同的表示法
      const [vector] = await ports.embedding.embed([question], 'query');
      if (!vector) throw new EmbeddingError('嵌入服務未回傳向量');
      return vector;
    } catch (error) {
      throw this.unavailable(error, '問句向量化失敗');
    }
  }

  private async generate(
    ports: HandbookPorts,
    request: { question: string; locale: Locale; context: AnswerContext[] },
  ) {
    try {
      return await ports.answer.answer(request);
    } catch (error) {
      throw this.unavailable(error, '生成作答失敗');
    }
  }

  /**
   * 外部服務的失敗一律轉成「問答暫時不可用」。
   *
   * 供應商的錯誤訊息只進日誌不進回應——那些訊息可能含金鑰片段或內部端點，
   * 而且對使用者沒有意義。
   */
  private unavailable(error: unknown, context: string): AppError {
    if (error instanceof EmbeddingError || error instanceof AnswerError) {
      this.deps.logger.error({ err: error }, `手冊問答：${context}`);
      return new AppError(ErrorCode.HANDBOOK_SERVICE_UNAVAILABLE, { status: 503, cause: error });
    }
    if (error instanceof AppError) return error;
    this.deps.logger.error({ err: error }, `手冊問答：${context}`);
    return new AppError(ErrorCode.HANDBOOK_SERVICE_UNAVAILABLE, { status: 503, cause: error });
  }

  private async loadActiveCorpus(): Promise<LoadedCorpus | null> {
    const active = await this.deps.prisma.handbookCorpus.findFirst({
      where: { isActive: true },
      select: { id: true, importedAt: true, chunkCount: true },
    });
    if (!active) {
      this.cache = null;
      return null;
    }
    if (this.cache?.id === active.id) return this.cache;

    // 同時進來的請求共用一次載入，不各自撈一份 1.5 MB
    this.loading ??= this.readChunks(active).finally(() => {
      this.loading = null;
    });
    return this.loading;
  }

  private async readChunks(active: {
    id: string;
    importedAt: Date;
    chunkCount: number;
  }): Promise<LoadedCorpus> {
    const rows = await this.deps.prisma.handbookChunk.findMany({
      where: { corpusId: active.id },
      orderBy: { position: 'asc' },
    });

    const loaded: LoadedCorpus = {
      id: active.id,
      importedAt: active.importedAt,
      chunkCount: active.chunkCount,
      chunks: rows.map((row) => ({
        chapter: row.chapter,
        sectionEn: row.sectionEn,
        sectionZh: row.sectionZh,
        contentEn: row.contentEn,
        contentZh: row.contentZh,
        embeddingEn: toVector(row.embeddingEn),
        embeddingZh: toVector(row.embeddingZh),
      })),
    };
    this.cache = loaded;
    this.deps.logger.info(
      { corpusId: active.id, chunks: loaded.chunks.length },
      '手冊問答：載入語料',
    );
    return loaded;
  }
}

/** 未就緒的回應。原因只在呼叫端允許時附上。 */
function notReady(includeReason: boolean, reason: HandbookNotReadyReason): HandbookStatus {
  return includeReason
    ? { ready: false, corpus: null, notReadyReason: reason }
    : { ready: false, corpus: null };
}

/** 依問句語言挑選要比對的向量：中英文各比對同語言一側，日文兩側都比對。 */
function candidatesFor(chunks: LoadedChunk[], locale: Locale): MultiVectorCandidate<LoadedChunk>[] {
  const sides = corpusSidesFor(locale);
  return chunks.map((chunk) => ({
    vectors: sides.map((side) => (side === 'zh' ? chunk.embeddingZh : chunk.embeddingEn)),
    value: chunk,
  }));
}

/**
 * 來源的章節名稱以哪種語言呈現。
 *
 * 日文沒有對應的語料，優先用中文：中文是手冊的原文，引用原文標題讓使用者
 * 能回頭對照；漢字標題對日文讀者也多半可讀。英文是譯文，多繞一層翻譯。
 * 任一側缺漏時退回另一側，不留空白。
 */
function sectionTitleFor(chunk: LoadedChunk, locale: Locale): string {
  switch (locale) {
    case 'zh-TW':
    case 'ja':
      return chunk.sectionZh || chunk.sectionEn;
    case 'en':
      return chunk.sectionEn || chunk.sectionZh;
    default:
      return assertNever(locale, 'locale');
  }
}

/**
 * 只列出生成端實際用到的區塊。
 *
 * 不是「檢索到的都列上」：檢索是粗篩，列出未被使用的章節會讓使用者去核對
 * 一段根本沒有答案的原文，而那會侵蝕他對有用來源的信任。
 */
function citationsFor(
  ranked: { value: LoadedChunk }[],
  usedIndices: number[],
  locale: Locale,
): HandbookCitation[] {
  const seen = new Set<string>();
  const citations: HandbookCitation[] = [];

  for (const index of usedIndices) {
    const chunk = ranked[index]?.value;
    if (!chunk) continue;

    const section = sectionTitleFor(chunk, locale);
    const key = `${chunk.chapter}\u0000${section}`;
    // 同一節被切成多個區塊時只列一次
    if (seen.has(key)) continue;
    seen.add(key);
    citations.push({ chapter: chunk.chapter, section });
  }

  return citations;
}
