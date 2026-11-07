import type { Unit } from './units';

/**
 * 把雙語單元組裝成可檢索的區塊。
 *
 * 三個設計決定，都來自實測而非臆測：
 *
 * 1. **標題不單獨成塊。** 236 個標題的中位數只有 9 tokens，單獨檢索出來
 *    只會得到「Leave Policy」四個字，答不了任何問題。它們改為附在內容上當脈絡。
 *
 * 2. **切點永遠落在單元邊界。** 最大的內文單元 641 tokens、表格列 275 tokens，
 *    都在上限之內，因此不需要從句子中間切。切在句中會讓兩塊都失去完整語意。
 *
 * 3. **依大小而非種類決定聚合。** 稅率表每列只有 14 tokens（「21000 以下｜免稅」），
 *    單獨一塊毫無意義；請假表每列卻有 200 tokens 且自成完整規定。
 *    同一條大小規則同時處理兩者，不必為表格另立例外。
 */

/** 聚合的目標大小。達到即收束，下一個單元另起一塊 */
const TARGET_TOKENS = 450;

/**
 * 區塊的最小規模。小於此值的尾巴併回前一塊。
 *
 * 不做這件事就會出現「前一塊 442 tokens、下一塊 10 tokens」這種切法——
 * 尾巴只是剛好跨過門檻被推出去的一句話（實測有一塊只有「自殘或自殺。」五個字），
 * 它脫離上下文之後既檢索不到、檢索到也答不了問題。
 */
const MIN_TOKENS = 80;

/**
 * 中文側被視為「過於單薄」的比例。
 *
 * 稅率、扣繳級距這類表格的數值列沒有中文對譯，中文側聚合起來只剩零星碎片
 * （實測有一塊英文 228 tokens、中文只有 36）。這種區塊若只用中文側建向量，
 * 中文問句會檢索到一塊讀不出答案的內容——比檢索不到更糟。
 */
const THIN_RATIO = 0.35;

export interface Chunk {
  id: string;
  /** 章名，例如「人力資源政策篇」 */
  chapter: string;
  /** 小節標題，雙語 */
  section: { en: string; zh: string };
  en: string;
  zh: string;
  /**
   * 實際送去做 embedding 的文字，兩種語言各一份。
   *
   * 內容前面織入章節脈絡——表格列尤其需要：`Up to 21000 | Nil` 單獨看
   * 不知道是什麼，加上「人力資源政策篇 › 薪資組成 ／ 月薪｜PT 扣除額」
   * 才成為一個找得到、也看得懂的事實。
   */
  embed: { en: string; zh: string };
  /** 可回溯到 units.json 的原始索引 */
  unitIndices: number[];
  tokens: { en: number; zh: number };
  /**
   * 中文側過於單薄（或完全沒有），中文向量已改用英文內容補足。
   *
   * 保留這個標記是為了讓下游知道「這一塊的中文答案要靠即席翻譯」，
   * 而不是以為中文內容本來就這麼少。
   */
  zhThin?: true;
}

/**
 * 粗估 token 數。
 *
 * 不引入 tokenizer：這裡只用來決定聚合邊界，誤差百分之十不影響結果，
 * 而為此多一個相依套件（且多數 tokenizer 對中文的估算也只是近似）不划算。
 */
export function estimateTokens(text: string): number {
  const cjk = (text.match(/[一-鿿㐀-䶿]/g) ?? []).length;
  return Math.ceil(cjk / 1.5 + (text.length - cjk) / 4);
}

/** 把表格列的欄位名織進文字，讓它脫離表格也讀得懂。 */
function weaveColumns(value: string, columns: string[] | undefined): string {
  if (!columns || columns.length === 0) return value;
  const cells = value.split(' | ');
  if (cells.length !== columns.length) return value;
  return cells.map((cell, i) => `${columns[i]}：${cell}`).join('；');
}

interface Group {
  chapter: string;
  section: { en: string; zh: string };
  units: Unit[];
}

/**
 * 依章節把單元分組，並從標題單元取出雙語小節名。
 *
 * 單元上的 `sectionPath` 只存了一種語言（有英文時取英文），
 * 但中文問句需要中文的小節名才檢索得準，所以這裡回頭用標題單元補齊。
 */
function groupBySection(units: Unit[]): Group[] {
  const groups: Group[] = [];
  let current: Group | null = null;
  let pendingHeading: { en: string; zh: string } | null = null;

  for (const unit of units) {
    const chapter = unit.sectionPath[0] ?? '';
    const sectionKey = unit.sectionPath.join(' › ');

    if (unit.kind === 'heading') {
      // 標題不進內容，只負責提供雙語小節名給接下來的單元
      pendingHeading = { en: unit.en, zh: unit.zh };
      continue;
    }

    if (!current || current.units[0]?.sectionPath.join(' › ') !== sectionKey) {
      current = {
        chapter,
        section: pendingHeading ?? {
          en: unit.sectionPath[1] ?? unit.sectionPath[0] ?? '',
          zh: '',
        },
        units: [],
      };
      groups.push(current);
    }
    current.units.push(unit);
  }

  return groups;
}

/** 組裝 embedding 用的文字：章節脈絡在前，內容在後。 */
function buildEmbedText(chapter: string, section: string, body: string): string {
  const context = [chapter, section].filter(Boolean).join(' › ');
  return context ? `${context}\n${body}` : body;
}

export function buildChunks(units: Unit[]): Chunk[] {
  const chunks: Chunk[] = [];

  for (const group of groupBySection(units)) {
    let batch: Unit[] = [];
    let size = 0;

    const flush = (): void => {
      if (batch.length === 0) return;

      const en = batch
        .map((u) => weaveColumns(u.en, u.columns))
        .filter(Boolean)
        .join('\n');
      const zh = batch
        .map((u) => weaveColumns(u.zh, u.columns))
        .filter(Boolean)
        .join('\n');

      const sectionEn = group.section.en || group.section.zh;
      const sectionZh = group.section.zh || group.section.en;
      const enTokens = estimateTokens(en);
      const zhTokens = estimateTokens(zh);

      /*
       * 中文側單薄時，把英文內容一併納入中文向量。
       *
       * 這類區塊的事實（稅率、金額、級距）只存在於英文側；只用中文碎片建向量，
       * 中文問句不是檢索不到，而是檢索到一塊沒有答案的內容——那更難察覺。
       */
      const zhThin = zh === '' || zhTokens < enTokens * THIN_RATIO;
      const zhBody = zhThin && en !== '' ? [zh, en].filter(Boolean).join('\n') : zh;

      chunks.push({
        id: `c${String(chunks.length).padStart(4, '0')}`,
        chapter: group.chapter,
        section: group.section,
        en,
        zh,
        embed: {
          en: buildEmbedText(group.chapter, sectionEn, en || zh),
          zh: buildEmbedText(group.chapter, sectionZh, zhBody),
        },
        unitIndices: batch.map((u) => u.index),
        tokens: { en: enTokens, zh: zhTokens },
        ...(zhThin && en !== '' ? { zhThin: true as const } : {}),
      });

      batch = [];
      size = 0;
    };

    const startIndex = chunks.length;

    for (const unit of group.units) {
      const unitSize = estimateTokens(unit.en) + estimateTokens(unit.zh);
      // 先收束再放入：讓每一塊盡量貼近目標大小，而不是超過之後才切
      if (size > 0 && size + unitSize > TARGET_TOKENS) flush();
      batch.push(unit);
      size += unitSize;
    }
    flush();

    /*
     * 併掉過小的尾巴。
     *
     * 門檻是硬切的，所以最後一塊常常只是「剛好跨過界」的一兩句話。
     * 與其讓它孤零零地進向量庫，不如併回前一塊——稍微超過目標大小無妨，
     * 一塊讀不懂的碎片才是真的浪費。
     */
    const produced = chunks.slice(startIndex);
    if (produced.length >= 2) {
      const last = produced[produced.length - 1];
      if (last.tokens.en + last.tokens.zh < MIN_TOKENS) {
        const prev = produced[produced.length - 2];
        prev.en = [prev.en, last.en].filter(Boolean).join('\n');
        prev.zh = [prev.zh, last.zh].filter(Boolean).join('\n');
        prev.unitIndices = [...prev.unitIndices, ...last.unitIndices];
        prev.tokens = { en: estimateTokens(prev.en), zh: estimateTokens(prev.zh) };
        const sectionEn = prev.section.en || prev.section.zh;
        const sectionZh = prev.section.zh || prev.section.en;
        const thin = prev.zh === '' || prev.tokens.zh < prev.tokens.en * THIN_RATIO;
        prev.embed = {
          en: buildEmbedText(prev.chapter, sectionEn, prev.en || prev.zh),
          zh: buildEmbedText(
            prev.chapter,
            sectionZh,
            thin && prev.en ? [prev.zh, prev.en].filter(Boolean).join('\n') : prev.zh,
          ),
        };
        if (thin && prev.en) prev.zhThin = true;
        else delete prev.zhThin;
        chunks.pop();
      }
    }
  }

  return chunks;
}
