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

/**
 * 問答無法使用的實際原因。
 *
 * 對一般使用者而言「答不了」就是答不了，分辨原因沒有意義也無從處理；
 * 但對管理者而言，「金鑰沒設」與「語料沒匯入」是兩件完全不同的事，
 * 處理方式一個在部署平台、一個在本機指令。只給管理者是因為前者會洩漏
 * 部署狀態，那不是一般使用者該看到的東西。
 */
export const HandbookNotReadyReason = {
  /** 未設定嵌入或作答的供應商（HANDBOOK_PROVIDER 為 none） */
  PROVIDER_NOT_CONFIGURED: 'provider_not_configured',
  /** 供應商設定完成，但資料庫中沒有啟用中的語料 */
  CORPUS_NOT_IMPORTED: 'corpus_not_imported',
} as const;

export type HandbookNotReadyReason =
  (typeof HandbookNotReadyReason)[keyof typeof HandbookNotReadyReason];

export interface HandbookStatus {
  ready: boolean;
  corpus: HandbookCorpusInfo | null;
  /**
   * 未就緒的原因。**只有管理者拿得到**，其餘身分一律為 undefined。
   * ready 為 true 時不存在。
   */
  notReadyReason?: HandbookNotReadyReason;
}

/**
 * 由問句本身判定作答語言。
 *
 * 不看使用者的介面語系：同一個人可能以英文詢問法規用語、以中文詢問日常規定，
 * 強制跟隨介面語系會答非所問。
 *
 * 判定順序：先看假名、再看漢字。日文與中文共用漢字，只看漢字會把日文問句
 * 誤判為中文；中文問句不會出現假名，因此假名是日文的決定性特徵。
 * 已知限制：完全以漢字寫成的日文問句（例如「有給休暇日数」）會被判為中文——
 * 這類問句少見，誤判後仍依正確內容作答，只是作答語言不符。
 *
 * 漢字優先於英文：中文問句幾乎不可能完全不含中文字，而英文問句夾帶中文字的
 * 情況（例如引用手冊的中文章節名）本來就該以中文回答。
 */
export function detectQuestionLanguage(question: string): 'zh-TW' | 'en' | 'ja' {
  // 平假名 U+3040–309F、片假名 U+30A0–30FF（含長音符ー）、半形片假名 U+FF66–FF9F
  if (/[぀-ゟ゠-ヿｦ-ﾟ]/.test(question)) return 'ja';
  return /[\u4e00-\u9fff\u3400-\u4dbf]/.test(question) ? 'zh-TW' : 'en';
}
