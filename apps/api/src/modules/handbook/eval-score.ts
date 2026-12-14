/**
 * 評估集的計分。
 *
 * 與執行工具分開是因為這裡的每一條判準都可能寫錯，而寫錯的代價是整輪付費執行
 * 回報出一組沒有意義的數字——看起來像結論，實際上是 bug。這些函式全是純函式，
 * 以人工構造的資料測得到。
 */

/** 章節的分隔符號，與評估集中 expectedSection 的寫法一致。 */
export const SECTION_SEPARATOR = ' › ';

export type EvalLang = 'zh' | 'en' | 'ja';
export type EvalCategory = 'table' | 'narrative' | 'absent';

export interface EvalQuestion {
  id: string;
  lang: EvalLang;
  category: EvalCategory;
  question: string;
  expectedSection: string | null;
  expectedFacts?: string[];
  mustRefuse?: boolean;
}

export function sectionKey(chapter: string, section: string): string {
  return chapter + SECTION_SEPARATOR + section;
}

/**
 * 建立章節的正規化對照表。
 *
 * 一個區塊有中英兩種章節寫法，評估集只會寫其中一種，而回應的章節名跟著作答
 * 語言走。兩種寫法都對應到同一個鍵，比對才不會因為問句語言而全部落空。
 */
export function buildCanonical(
  chunks: { chapter: string; sectionEn: string; sectionZh: string }[],
): Map<string, string> {
  const canonical = new Map<string, string>();
  for (const c of chunks) {
    const key = sectionKey(c.chapter, c.sectionZh || c.sectionEn);
    canonical.set(sectionKey(c.chapter, c.sectionZh), key);
    canonical.set(sectionKey(c.chapter, c.sectionEn), key);
  }
  return canonical;
}

/** 查不到對照時回傳原值：寧可報成未命中，也不要靜默當成命中。 */
export function normalizeSection(
  canonical: Map<string, string>,
  chapter: string,
  section: string,
): string {
  return canonical.get(sectionKey(chapter, section)) ?? sectionKey(chapter, section);
}

/** 評估集裡寫的章節字串也要正規化。 */
export function normalizeExpected(
  canonical: Map<string, string>,
  expected: string | null,
): string | null {
  if (!expected) return null;
  return canonical.get(expected) ?? expected;
}

/** 中日韓表意文字在實字中的佔比。標點、數字與空白不計入。 */
export function cjkRatio(text: string): number {
  const letters = text.replace(/[\s\d\p{P}\p{S}]/gu, '');
  if (letters.length === 0) return 0;
  return (letters.match(/[一-鿿㐀-䶿]/g) ?? []).length / letters.length;
}

/** 日文假名（平假名、片假名、半形片假名）在實字中的佔比。標點、數字與空白不計入。 */
export function kanaRatio(text: string): number {
  const letters = text.replace(/[\s\d\p{P}\p{S}]/gu, '');
  if (letters.length === 0) return 0;
  return (letters.match(/[぀-ゟ゠-ヿｦ-ﾟ]/g) ?? []).length / letters.length;
}

/**
 * 答案是否寫成了問句的語言。
 *
 * 不看服務回報的 locale——那只是語言判定函式的回音，而要抓的正是
 * 「判定對了但模型仍以另一種語言作答」，那種情形 locale 看不出來。
 *
 * 門檻不對稱：中文答案夾雜英文術語（ESIC、PF、Rs.）是正常的，
 * 英文答案出現成句中文不是。
 *
 * 日文以假名判定：日文與中文共用漢字，只看漢字分不出兩者。一般日文文句的
 * 假名佔比遠高於門檻，即使法規用語多以漢字書寫；反過來，中文答案不該出現假名。
 */
export function answerLanguageOk(answer: string, lang: EvalLang): boolean {
  const cjk = cjkRatio(answer);
  const kana = kanaRatio(answer);
  switch (lang) {
    case 'zh':
      return cjk > 0.3 && kana < 0.05;
    case 'en':
      return cjk + kana < 0.1;
    case 'ja':
      return kana > 0.15;
  }
}

/**
 * 關鍵事實出現在答案中的數量。
 *
 * 只是字串比對，不是正確性判斷——它抓得到「章節對了但數字沒出現」，
 * 抓不到「數字出現了但用錯地方」。報表上要分開呈現，不能當成準確率。
 */
export function countFacts(answer: string, facts: string[] | undefined): number {
  if (!facts || facts.length === 0) return 0;
  const strip = (s: string) => s.replace(/[,\s]/g, '').toLowerCase();
  const normalized = strip(answer);
  return facts.filter((f) => normalized.includes(strip(f))).length;
}

export interface JudgeInput {
  question: EvalQuestion;
  grounded: boolean;
  citationCount: number;
  /** 期望章節是否出現在引用中。無期望章節時為 null */
  cited: boolean | null;
  /** 期望章節是否出現在檢索結果中。無期望章節時為 null */
  retrieved: boolean | null;
  languageOk: boolean;
  factsFound: number;
}

export interface Judgement {
  pass: boolean;
  reason: string;
}

/**
 * 單題的判定。
 *
 * 拒答題與可答題的通過條件完全不同：前者要的是「沒有答案時閉嘴」，
 * 後者要的是「有答案時指得出出處」。混在同一條判準裡會讓兩種失敗互相掩蓋。
 */
export function judge(input: JudgeInput): Judgement {
  const { question, grounded, citationCount, cited, retrieved, languageOk, factsFound } = input;

  if (question.mustRefuse) {
    if (grounded) return { pass: false, reason: '應拒答卻作答了' };
    // 拒答卻附來源是更隱蔽的錯：使用者會以為真有出處可查
    if (citationCount > 0) return { pass: false, reason: '拒答卻附了來源' };
    if (!languageOk) return { pass: false, reason: '拒答內容語言錯誤' };
    return { pass: true, reason: '拒答正確' };
  }

  // 誤拒答排第一個判：使用者會因此以為手冊沒有這條規定，比答錯更傷
  if (!grounded) return { pass: false, reason: '誤拒答' };
  if (!languageOk) return { pass: false, reason: '作答語言錯誤' };
  if (!cited) {
    return { pass: false, reason: retrieved ? '檢索到但未引用' : '檢索未命中' };
  }

  const factsTotal = question.expectedFacts?.length ?? 0;
  if (factsTotal > 0 && factsFound === 0) {
    // 章節對但數字沒出現，多半是脈絡被截斷或模型概括了
    return { pass: false, reason: '命中但關鍵事實未出現' };
  }
  return { pass: true, reason: '命中' };
}

export interface ScoredQuestion {
  category: EvalCategory;
  lang: EvalLang;
  retrieved: boolean | null;
  cited: boolean | null;
  grounded: boolean;
  languageOk: boolean;
  pass: boolean;
}

export interface Summary {
  /** 檢索命中率：期望章節有沒有進到前 N 名。這一關不過，作答再好也沒用 */
  retrievalHitRate: number | null;
  /** 引用命中率：最終答案有沒有標到對的章節。這是使用者看得見的那個數字 */
  citationHitRate: number | null;
  /** 拒答正確率：手冊未涵蓋的題目有沒有確實拒答 */
  refusalAccuracy: number | null;
  /** 誤拒答率：手冊寫了卻說沒寫 */
  falseRefusalRate: number | null;
  languageAccuracy: number | null;
  passRate: number | null;
}

/** 分母為零時回傳 null 而非 0——「沒有這類題目」與「全錯」是兩回事。 */
export function ratio(hit: number, total: number): number | null {
  return total === 0 ? null : hit / total;
}

export function summarize(results: ScoredQuestion[]): Summary {
  const answerable = results.filter((r) => r.category !== 'absent');
  const absent = results.filter((r) => r.category === 'absent');

  return {
    retrievalHitRate: ratio(answerable.filter((r) => r.retrieved).length, answerable.length),
    citationHitRate: ratio(answerable.filter((r) => r.cited).length, answerable.length),
    refusalAccuracy: ratio(absent.filter((r) => r.pass).length, absent.length),
    falseRefusalRate: ratio(answerable.filter((r) => !r.grounded).length, answerable.length),
    languageAccuracy: ratio(results.filter((r) => r.languageOk).length, results.length),
    passRate: ratio(results.filter((r) => r.pass).length, results.length),
  };
}

/** 人看的百分比。分母為零時明確顯示為「—」，不要印出 0% 讓人誤會。 */
export function formatRate(hit: number, total: number): string {
  if (total === 0) return '—';
  return Math.round((hit / total) * 100) + '%（' + hit + '/' + total + '）';
}
