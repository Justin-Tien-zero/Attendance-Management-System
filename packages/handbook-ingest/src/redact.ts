/**
 * 去識別化。
 *
 * 目的是讓解析產物能對外展示：保留「創辦人」「董事長」這類**職稱**，
 * 移除真實人名與公司名稱。職稱是手冊的語意，人名與公司名不是。
 *
 * **規則清單本身就是識別資訊**（看到清單就知道是哪家公司），因此它放在
 * private/ 底下而不寫死在程式裡。這個模組對任何特定公司一無所知。
 */

export interface RedactionRule {
  /** 要比對的字串。大小寫不敏感，但完全比對字面 */
  find: string;
  /** 取代成什麼。通常是職稱或泛稱 */
  replace: string;
}

export interface RedactionConfig {
  rules: RedactionRule[];
}

export interface RedactionReport {
  /**
   * 每條規則的命中次數。
   *
   * **key 經過遮蔽**：規則原文就是公司名與人名，而這份報告會寫進對外展示的
   * 輸出目錄。用原文當 key 等於在「去識別化報告」裡把識別資訊完整列一遍。
   */
  hits: { rule: string; replacement: string; count: number }[];
  total: number;
  /** 不依賴規則、通用的識別資訊掃描結果 */
  identifiers: { kind: string; samples: string[] }[];
  /**
   * 套用之後仍然殘留的詞。
   *
   * 不可能為空卻不檢查——長詞沒排在短詞前面時，`Acme Corp Industrial`
   * 會被先替換掉 `Acme Corp` 而留下 `… Industrial`，看起來像沒事，
   * 實際上公司仍可辨識。這份殘留清單是對外展示前的最後一道檢查。
   */
  residual: { term: string; count: number }[];
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 依規則替換文字。
 *
 * **長的規則先套用**：`Acme Corp Industrial Co., Ltd.` 必須整串換掉，
 * 若先命中較短的 `Acme Corp`，剩下的 `Industrial Co., Ltd.` 會留在原地。
 */
export function applyRedactions(text: string, rules: RedactionRule[]): string {
  const ordered = [...rules].sort((a, b) => b.find.length - a.find.length);
  let output = text;
  for (const rule of ordered) {
    output = output.replace(new RegExp(escapeRegExp(rule.find), 'gi'), rule.replace);
  }
  return output;
}

/** 計算一段文字裡各規則的命中次數。 */
export function countHits(text: string, rules: RedactionRule[]): Record<string, number> {
  const hits: Record<string, number> = {};
  for (const rule of rules) {
    const matches = text.match(new RegExp(escapeRegExp(rule.find), 'gi'));
    if (matches) hits[rule.find] = (hits[rule.find] ?? 0) + matches.length;
  }
  return hits;
}

/**
 * 檢查替換後是否仍有殘留。
 *
 * 一條規則的 `find` 若在輸出裡還找得到，代表這次去識別化沒有做乾淨——
 * 通常是替換字串本身又包含了原詞，或規則之間互相覆蓋。
 */
export function findResidual(
  text: string,
  rules: RedactionRule[],
): { term: string; count: number }[] {
  const residual: { term: string; count: number }[] = [];
  for (const rule of rules) {
    const matches = text.match(new RegExp(escapeRegExp(rule.find), 'gi'));
    if (matches) residual.push({ term: rule.find, count: matches.length });
  }
  return residual;
}

/**
 * 不依賴規則清單的識別資訊掃描。
 *
 * 規則清單只找得到「已經想到的詞」。網址與電子郵件是典型的漏網之魚——
 * 規則寫了 `Acme Corp`（有空格），卻擋不住網址裡的 `acmecorp.com`；
 * 而一個網域足以讓整份展示資料失去匿名性。
 *
 * 這個掃描不做替換，只負責在對外展示前把可疑之處指出來讓人決定。
 */
export function scanIdentifiers(text: string): { kind: string; samples: string[] }[] {
  const probes: [string, RegExp][] = [
    ['網址', /https?:\/\/[^\s)）」】,，]+/gi],
    ['電子郵件', /[\w.-]+@[\w.-]+\.[a-z]{2,}/gi],
    ['疑似網域', /\b[\w-]+\.(?:com|net|org|tw|cn|io)(?:\.[a-z]{2})?\b/gi],
  ];

  const found: { kind: string; samples: string[] }[] = [];
  for (const [kind, pattern] of probes) {
    const samples = [...new Set(text.match(pattern) ?? [])].filter(
      // example.com 是刻意替換後的佔位值，不算殘留
      (s) => !/(^|\.)example\.(com|org|net)/i.test(s),
    );
    if (samples.length > 0) found.push({ kind, samples: samples.slice(0, 8) });
  }
  return found;
}

/** 遮蔽規則原文：保留首字與長度，不洩漏內容。 */
export function maskTerm(term: string): string {
  const head = [...term].slice(0, 1).join('');
  return `${head}${'•'.repeat(Math.max([...term].length - 1, 1))}`;
}

export interface Redactable {
  en: string;
  zh: string;
  /** 章節路徑同樣由原文組成，必須一併處理 */
  sectionPath?: string[];
  /** 表格欄位名稱亦然 */
  columns?: string[];
}

/** 對一批單元套用去識別化，並回報結果。 */
export function redactAll<T extends Redactable>(
  units: T[],
  config: RedactionConfig,
): { units: T[]; report: RedactionReport } {
  // 以整個物件序列化後比對，而不是只看 en/zh——章節路徑與欄名同樣含原文
  const before = units.map((u) => JSON.stringify(u)).join('\n');
  const counts = countHits(before, config.rules);
  const hits = config.rules
    .filter((rule) => counts[rule.find])
    .map((rule) => ({
      rule: maskTerm(rule.find),
      replacement: rule.replace,
      count: counts[rule.find],
    }));

  /*
   * 所有攜帶原文的欄位都要處理，不只 en / zh。
   *
   * 章節路徑與表格欄名都是從標題複製來的；只洗 en/zh 會讓一個含公司網址的標題
   * 以 sectionPath 的形式留在輸出裡——而那是逐欄位處理必然會犯的錯。
   */
  const redacted = units.map((u) => ({
    ...u,
    en: applyRedactions(u.en, config.rules),
    zh: applyRedactions(u.zh, config.rules),
    ...(u.sectionPath
      ? { sectionPath: u.sectionPath.map((p) => applyRedactions(p, config.rules)) }
      : {}),
    ...(u.columns ? { columns: u.columns.map((c) => applyRedactions(c, config.rules)) } : {}),
  }));

  const after = redacted.map((u) => JSON.stringify(u)).join('\n');

  return {
    units: redacted,
    report: {
      hits,
      total: hits.reduce((sum, h) => sum + h.count, 0),
      residual: findResidual(after, config.rules),
      identifiers: scanIdentifiers(after),
    },
  };
}
