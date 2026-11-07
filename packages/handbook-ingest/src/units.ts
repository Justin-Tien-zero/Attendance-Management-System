import type { Block, ParagraphBlock } from './blocks';
import {
  classify,
  isSuspectSplit,
  splitBilingual,
  splitBilingualLines,
  type Bilingual,
} from './language';

/**
 * 把區塊整理成「雙語單元」——一個主題的英文與中文對譯成一組。
 *
 * 這是本專案雙語策略的落點：單元同時保留兩種語言，檢索時依問句語言比對
 * 對應那一側，但回傳整組當上下文。中文譯文較簡略時（手冊中確實有），
 * 英文原文仍在同一組裡補足資訊，不會因為「剛好檢索到中文側」而漏掉細節。
 */

export interface Unit {
  /** 在文件中的順序，供排錯與回溯原文 */
  index: number;
  kind: 'heading' | 'text' | 'table-row';
  en: string;
  zh: string;
  /** 所屬章節，由最近的標題推得；最前面是最上層 */
  sectionPath: string[];
  /** 表格列才有：該列的欄位名稱，供組合成可讀的句子 */
  columns?: string[];
  /** 原文沒有中譯。Phase 2 必須改用英文側建立中文向量，否則中文問句檢索不到它 */
  zhMissing?: true;
  /**
   * 中英拆分的結果不可信，需人工檢視。
   *
   * 只在報告裡計數而不標記到單元上，等於知道「有七筆有問題」卻找不到是哪七筆——
   * 那種數字無法據以行動。
   */
  suspect?: true;
}

export interface ParseReport {
  blocks: number;
  paragraphs: number;
  tables: number;
  tocEntries: number;
  /** 正文中成功對應到目錄章節的標題數 */
  chapterHits: number;
  /** 判定為文件管理資訊而排除的區塊數 */
  excluded: number;
  units: number;
  headings: number;
  tableRows: number;
  /** 只有單一語言的單元。數量偏高代表配對規則需要調整 */
  enOnly: number;
  zhOnly: number;
  /** 中英拆分結果可疑的單元，需要人工檢視 */
  suspectSplits: number;
}

export interface TocEntry {
  en: string;
  zh: string;
  page: number;
  /**
   * 0 = 章，1 = 章底下的小節。
   *
   * 目錄本身是平的（章與小節都各佔一列、都有頁碼），但這份文件的中文章名
   * 一律以「篇」結尾——公司介紹篇、權利與義務篇、人力資源政策篇…
   * 那是文件自己帶的層級標記，比用標題長度猜可靠。
   */
  level: 0 | 1;
  /** 所屬章的名稱。章本身為 undefined */
  chapter?: string;
}

export interface Toc {
  /** 目錄所在的區塊索引；-1 表示找不到 */
  index: number;
  entries: TocEntry[];
}

/**
 * 找出目錄。
 *
 * 目錄在這份手冊裡是**一個表格**，不是一連串段落——這點只有在正確處理表格之後
 * 才看得出來。它的每一列是「中英相連的標題｜頁碼」。
 *
 * 找到它的價值不只是知道正文從哪開始：目錄就是這份文件唯一的權威章節清單。
 * 內文沒有任何 Heading 樣式可用，章節歸屬只能靠它比對。
 */
export function findToc(blocks: Block[]): Toc {
  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i];
    if (block.kind !== 'table' || block.rows.length < 10) continue;

    const pageRows = block.rows.filter((r) => r.length >= 2 && /^\d{1,3}$/.test(r[1].trim()));
    // 過半的列是「標題＋頁碼」才認定為目錄，避免誤判正文中的數值表
    if (pageRows.length < block.rows.length / 2) continue;

    let currentChapter: string | undefined;
    const entries: TocEntry[] = pageRows.map((r) => {
      const parts = splitBilingual(r[0]);
      const level: 0 | 1 = /篇s*$/.test(parts.zh) ? 0 : 1;
      if (level === 0) currentChapter = parts.zh || parts.en;
      return {
        en: parts.en,
        zh: parts.zh,
        page: Number(r[1].trim()),
        level,
        ...(level === 1 && currentChapter ? { chapter: currentChapter } : {}),
      };
    });
    return { index: i, entries };
  }
  return { index: -1, entries: [] };
}

/**
 * 版本修訂履歷。
 *
 * 文件末尾記錄「版次／發布日期／修訂條文」，那是文件管理資訊而非手冊內容。
 * 留在語料裡不會有人問它，卻會在問到日期與版本時造成雜訊檢索。
 */
function isRevisionHistory(text: string): boolean {
  if (!text) return false;
  const markers = [
    /release\s*date/i,
    /revised\s*articles/i,
    /revision\s+of\s+resume/i,
    /修訂條文/,
    /版次/,
  ];
  return markers.filter((m) => m.test(text)).length >= 2;
}

/** 標題的判定：短、沒有句尾標點、不是編號。 */
function looksLikeHeading(text: string): boolean {
  if (text.length > 70) return false;
  if (/[.。;；]$/.test(text)) return false;
  if (/^\d+([./-]\d+)*$/.test(text)) return false;
  return true;
}

/** 正規化後比對，用來判斷某個標題是否就是目錄裡的章節。 */
function normalise(text: string): string {
  return text.toLowerCase().replace(/[\s:：.,，、()（）&]/g, '');
}

/** 把連續同語言的段落合併成一段。手冊中有整段英文後才接整段中文的寫法。 */
function groupRuns(paragraphs: ParagraphBlock[]): { lang: string; text: string }[] {
  const runs: { lang: string; text: string }[] = [];
  for (const p of paragraphs) {
    const lang = classify(p.text);
    if (lang === 'none') continue;
    const last = runs[runs.length - 1];
    /*
     * 標題不與相鄰段落合併，即使語言相同。
     *
     * 手冊多數章節是「英文標題→中文標題」，但招募那一節反過來寫成
     * 「中文標題→中文標題→英文標題」。若把連續的中文標題併成一段，
     * 兩個標題之間的邊界就消失了，後面的英文標題會配不到對譯而落單。
     */
    const mergeable =
      last &&
      last.lang === lang &&
      lang !== 'mixed' &&
      !looksLikeHeading(p.text) &&
      !looksLikeHeading(last.text);

    if (mergeable) {
      last.text = `${last.text}\n${p.text}`;
      continue;
    }
    runs.push({ lang, text: p.text });
  }
  return runs;
}

/**
 * 把一連串區塊轉成雙語單元。
 *
 * 段落依「英文段後接中文段」配對；表格則一列一個單元，因為一列就是一個完整的
 * 規定（例如「事假｜實習生、技術人員、工程師｜每年 12 天…」），拆開就失去意義。
 */
export interface BuildOptions {
  /**
   * 整章排除的章節名（中文或英文皆可，比對時忽略空白與標點）。
   *
   * 用於「公司介紹篇」這類章節：它是識別資訊最密集的地方（排名、市占率、
   * 營收、員工數加起來足以指認出公司），而員工幾乎不會問它——
   * 他們問的是病假怎麼請、加班費怎麼算。排除它同時提升匿名性與檢索品質。
   */
  excludeChapters?: string[];
}

export function buildUnits(
  blocks: Block[],
  toc: Toc,
  options: BuildOptions = {},
): { units: Unit[]; report: ParseReport } {
  const body = blocks.slice(toc.index + 1);
  const units: Unit[] = [];
  const sectionPath: string[] = [];
  let suspectSplits = 0;
  let chapterHits = 0;
  let excluded = 0;

  // 目錄的章節名（中英各建一份索引），用來辨認正文中的章節標題
  const chapters = new Map<string, TocEntry>();
  for (const entry of toc.entries) {
    if (entry.en) chapters.set(normalise(entry.en), entry);
    if (entry.zh) chapters.set(normalise(entry.zh), entry);
  }

  /*
   * 被排除的章節名。
   *
   * 設定裡可能只寫了中文或只寫了英文，但正文的章節標題用哪一種語言並不固定，
   * 因此透過目錄把同一章的兩種語言都展開——否則設定寫「公司介紹篇」卻遇到
   * 標題是 `Company Introduction` 時會整章漏掉，而漏掉的正是要藏起來的那一章。
   */
  const excludedChapters = new Set<string>();
  for (const name of options.excludeChapters ?? []) {
    const key = normalise(name);
    excludedChapters.add(key);
    const entry = chapters.get(key);
    if (entry?.en) excludedChapters.add(normalise(entry.en));
    if (entry?.zh) excludedChapters.add(normalise(entry.zh));
  }

  const inExcludedChapter = (): boolean =>
    sectionPath.length > 0 && excludedChapters.has(normalise(sectionPath[0]));

  const push = (unit: Omit<Unit, 'index' | 'sectionPath'>): void => {
    // 修訂履歷不是手冊內容，不進語料
    if (isRevisionHistory(unit.en) || isRevisionHistory(unit.zh)) {
      excluded += 1;
      return;
    }
    if (inExcludedChapter()) {
      excluded += 1;
      return;
    }
    units.push({
      ...unit,
      ...(unit.en && !unit.zh ? { zhMissing: true as const } : {}),
      index: units.length,
      sectionPath: [...sectionPath],
    });
  };

  let cursor = 0;
  while (cursor < body.length) {
    const block = body[cursor];

    if (block.kind === 'table') {
      const [header, ...rows] = block.rows;
      const columns = (header ?? []).map((c) => splitBilingual(c).en || c);
      for (const row of rows) {
        const cells = row.map(splitBilingual);
        const rowSuspect = cells.some(isSuspectSplit);
        if (rowSuspect) suspectSplits += 1;
        push({
          ...(rowSuspect ? { suspect: true as const } : {}),
          kind: 'table-row',
          en: cells
            .map((c) => c.en)
            .filter(Boolean)
            .join(' | '),
          zh: cells
            .map((c) => c.zh)
            .filter(Boolean)
            .join(' | '),
          columns,
        });
      }
      cursor += 1;
      continue;
    }

    // 收集到下一個表格為止的連續段落，合併成語言區段後配對
    const paragraphs: ParagraphBlock[] = [];
    while (cursor < body.length && body[cursor].kind === 'paragraph') {
      paragraphs.push(body[cursor] as ParagraphBlock);
      cursor += 1;
    }

    /*
     * 分兩階段：先把區段正規化成「中英配對」，再處理標題與章節。
     *
     * 不能一氣呵成的原因有二：
     *   一、mixed 區段可能展開成**多個**配對（整段都是換行堆起來的標題清單）；
     *   二、mixed 區段也可能**塌縮成純中文**（英文側其實只是句首的年份），
     *       而它真正的英文對譯在前一個區段裡，必須留到下一階段才合得起來。
     */
    const runs = groupRuns(paragraphs);
    const candidates: { pair: Bilingual; suspect: boolean }[] = [];

    for (let i = 0; i < runs.length; i += 1) {
      const run = runs[i];

      if (run.lang === 'mixed') {
        if (run.text.includes('\n')) {
          for (const p of splitBilingualLines(run.text))
            candidates.push({ pair: p, suspect: false });
          continue;
        }
        const p = splitBilingual(run.text);
        const suspect = isSuspectSplit(p);
        if (suspect) suspectSplits += 1;
        candidates.push({ pair: p, suspect });
        continue;
      }

      if (run.lang === 'en' && runs[i + 1]?.lang === 'zh') {
        candidates.push({ pair: { en: run.text, zh: runs[i + 1].text }, suspect: false });
        i += 1;
        continue;
      }

      candidates.push({
        pair: run.lang === 'en' ? { en: run.text, zh: '' } : { en: '', zh: run.text },
        suspect: false,
      });
    }

    /*
     * 把相鄰的單語配對合起來。
     *
     * 兩個方向都要處理：手冊多數是「英文在前」，但招募那一節寫成「中文在前」。
     * 只處理單一方向的話，順序相反的章節會整片落單——而那不是文件的錯，
     * 是解析器不該假設全篇只有一種寫法。
     */
    const paired: typeof candidates = [];
    for (const item of candidates) {
      const prev = paired[paired.length - 1];
      if (!prev) {
        paired.push(item);
        continue;
      }
      const prevEnOnly = prev.pair.en !== '' && prev.pair.zh === '';
      const prevZhOnly = prev.pair.zh !== '' && prev.pair.en === '';
      const itemEnOnly = item.pair.en !== '' && item.pair.zh === '';
      const itemZhOnly = item.pair.zh !== '' && item.pair.en === '';

      if ((prevEnOnly && itemZhOnly) || (prevZhOnly && itemEnOnly)) {
        prev.pair = { en: prev.pair.en || item.pair.en, zh: prev.pair.zh || item.pair.zh };
        continue;
      }
      paired.push(item);
    }

    for (const { pair, suspect } of paired) {
      const primary = pair.en || pair.zh;
      const heading = looksLikeHeading(primary) && !primary.includes('\n');
      if (heading) {
        /*
         * 層級以目錄為準，不用長度猜。
         *
         * 能在目錄裡找到的標題是章（第 0 層），其餘標題是章底下的小節（第 1 層）。
         * 先前用「字數少於 28 就算章」會把正文裡任何一個短標題誤升為章，
         * 導致 sectionPath 不斷被清空，章節歸屬整片失準。
         */
        const entry = chapters.get(normalise(pair.en)) ?? chapters.get(normalise(pair.zh));
        if (entry) chapterHits += 1;

        if (entry?.level === 0) {
          /*
           * 章：一律採用目錄登記的名稱，不用正文標題的字面。
           *
           * 同一章的正文標題可能是英文（Human Resources Policy），而它底下的小節
           * 透過 entry.chapter 拿到的是中文（人力資源政策篇）。兩者混用會讓同一章
           * 在輸出裡裂成兩個名字，檢索脈絡也跟著分裂。
           */
          sectionPath.length = 0;
          sectionPath.push(entry.zh || entry.en);
        } else if (entry?.level === 1 && entry.chapter) {
          // 小節：補上它在目錄裡登記的所屬章，讓章節路徑完整
          sectionPath.length = 0;
          sectionPath.push(entry.chapter, pair.en || pair.zh);
        } else {
          const depth = Math.min(sectionPath.length, 1);
          sectionPath.length = depth;
          sectionPath.push(pair.en || pair.zh);
        }
      }
      push({
        ...(suspect ? { suspect: true as const } : {}),
        kind: heading ? 'heading' : 'text',
        en: pair.en,
        zh: pair.zh,
      });
    }
  }

  const report: ParseReport = {
    blocks: blocks.length,
    paragraphs: blocks.filter((b) => b.kind === 'paragraph').length,
    tables: blocks.filter((b) => b.kind === 'table').length,
    tocEntries: toc.entries.length,
    chapterHits,
    excluded,
    units: units.length,
    headings: units.filter((u) => u.kind === 'heading').length,
    tableRows: units.filter((u) => u.kind === 'table-row').length,
    enOnly: units.filter((u) => u.en && !u.zh).length,
    zhOnly: units.filter((u) => u.zh && !u.en).length,
    suspectSplits,
  };

  return { units, report };
}
