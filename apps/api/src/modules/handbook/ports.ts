import type { Locale } from '@ams/shared';

/**
 * 問答所依賴的兩個外部服務，各自封裝為介面。
 *
 * 比照既有的寄信管道：業務模組只依賴介面，實作可抽換。這個專案剛因為部署平台
 * 封鎖 SMTP 而換過寄信供應商，換得掉正是因為當初有介面在。嵌入模型的選擇在
 * 評估集量測出結果之前本來就是暫定的，寫死等於預設不會換。
 */

/** 嵌入服務的失敗。呼叫端據此回傳「問答暫時不可用」而非讓例外逸出。 */
export class EmbeddingError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'EmbeddingError';
  }
}

export class AnswerError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'AnswerError';
  }
}

/**
 * 這段文字的用途：要被檢索的內容，或是拿來檢索的問句。
 *
 * 部分供應商（Voyage）會依此在文字前加上不同的前綴再向量化，官方文件明確要求
 * 不要省略——問句與內容的語意角色不同，用同一種表示法會損失檢索品質。
 * 不支援這個區分的供應商忽略它即可，介面上仍然要求講清楚。
 */
export type EmbeddingKind = 'document' | 'query';

export interface EmbeddingPort {
  /** 這個實作產生的向量所屬的模型名稱。與語料一併記錄，避免新舊向量混用 */
  readonly model: string;
  /** 向量維度 */
  readonly dimensions: number;
  /**
   * 把文字轉成向量。一次處理多筆以減少往返。
   *
   * kind 必須與實際用途相符：匯入語料時是 document，使用者提問時是 query。
   * 兩邊給錯會讓向量落在不同的表示空間，相似度仍然算得出來，但排序會變差
   * ——沒有任何錯誤訊息，只有檢索品質悄悄下降。
   *
   * @throws {EmbeddingError} 服務失敗或逾時
   */
  embed(texts: string[], kind: EmbeddingKind): Promise<Float32Array[]>;
}

/** 送進生成的一段手冊內容。中英兩側都給，因為部分區塊的中文側單薄。 */
export interface AnswerContext {
  chapter: string;
  sectionEn: string;
  sectionZh: string;
  contentEn: string;
  contentZh: string;
}

export interface AnswerRequest {
  question: string;
  /** 作答應使用的語言，由問句判定 */
  locale: Locale;
  context: AnswerContext[];
}

export interface AnswerResult {
  /**
   * 手冊中是否找得到依據。
   *
   * 由生成端回報而非由相似度推斷：相似度低不代表答不出來，高也不代表相關，
   * 單用門檻會同時產生漏答與錯答。
   */
  grounded: boolean;
  answer: string;
  /** 實際被用於作答的脈絡索引，對應 AnswerRequest.context 的位置 */
  usedContextIndices: number[];
}

export interface AnswerPort {
  readonly model: string;
  /**
   * 依據提供的脈絡作答。
   *
   * @throws {AnswerError} 服務失敗或逾時
   */
  answer(request: AnswerRequest): Promise<AnswerResult>;
}
