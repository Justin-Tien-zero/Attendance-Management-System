import { z } from 'zod';
import type { localeSchema } from './common';

/**
 * 手冊問答的契約。
 *
 * 回答的語言由**問句本身**決定，不是由使用者的介面語系決定——同一個人可能
 * 以英文詢問法規用語、以中文詢問日常規定，強制跟隨介面語系會答非所問。
 */

/**
 * 問句的長度上限（字元）。
 *
 * 上限同時是成本的上界：問句會被送進嵌入與生成兩個外部服務。
 * 取 500 字的理由是手冊問答的問題本來就短，超過這個長度多半是誤貼了整段文件。
 */
export const HANDBOOK_QUESTION_MAX_LENGTH = 500;

export const handbookAskSchema = z.object({
  question: z.string().trim().min(1).max(HANDBOOK_QUESTION_MAX_LENGTH),
});
export type HandbookAskInput = z.infer<typeof handbookAskSchema>;

/** 答案所依據的手冊段落。 */
export interface HandbookCitation {
  /** 章名，例如「人力資源政策篇」 */
  chapter: string;
  /** 小節名，以回答所用的語言呈現 */
  section: string;
}

export interface HandbookAnswer {
  /** 作答所用的語言，由問句判定 */
  locale: z.infer<typeof localeSchema>;
  /**
   * 手冊中是否找得到依據。
   *
   * 為 false 時 answer 是拒答說明，且 citations 必為空陣列——
   * 沒有依據就不該附上來源，那會讓使用者誤以為答案有出處。
   */
  grounded: boolean;
  answer: string;
  citations: HandbookCitation[];
}

/** 語料版本資訊，讓使用者看得出問答依據的是哪一次匯入。 */
export interface HandbookCorpusInfo {
  importedAt: string;
  chunkCount: number;
}

export interface HandbookStatus {
  ready: boolean;
  corpus: HandbookCorpusInfo | null;
}

/**
 * 由問句本身判定作答語言。
 *
 * 不看使用者的介面語系：同一個人可能以英文詢問法規用語、以中文詢問日常規定，
 * 強制跟隨介面語系會答非所問。
 *
 * 只要出現中日韓表意文字就視為中文——中文問句幾乎不可能完全不含中文字，
 * 而英文問句夾帶中文字的情況（例如引用手冊的中文章節名）本來就該以中文回答。
 */
export function detectQuestionLanguage(question: string): 'zh-TW' | 'en' {
  return /[\u4e00-\u9fff\u3400-\u4dbf]/.test(question) ? 'zh-TW' : 'en';
}
