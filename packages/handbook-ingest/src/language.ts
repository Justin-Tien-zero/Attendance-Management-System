/**
 * 中英文的判定與拆分。
 *
 * 這份手冊的雙語不是「整章英文、整章中文」，而是**段落級成對**：
 * 每個小主題先出現英文段，緊接著它的中文對譯。表格的儲存格更進一步，
 * 中英文直接相連且沒有任何分隔符（例如 `Casual leave事假`）。
 *
 * 因此語言判定是整個解析的地基——判錯會讓配對整批錯位。
 */

export type Language = 'en' | 'zh' | 'mixed' | 'none';

/** 中日韓統一表意文字。手冊的中文內容都落在這個區段。 */
const CJK = /[一-鿿㐀-䶿]/;
const CJK_GLOBAL = /[一-鿿㐀-䶿]/g;
const LATIN_GLOBAL = /[A-Za-z]/g;

/**
 * 縮寫與代碼。
 *
 * 「雇員國家保險(ESIC)」若直接數字母，會因為 ESIC 這四個字母被判成中英混合。
 * 這類全大寫的專有縮寫在本手冊裡極多（ESIC、LWF、TDS、CL、EL、INR…），
 * 它們屬於中文句子的一部分，不代表這一段是雙語。判定前先剔除。
 */
const ACRONYM = /\b[A-Z][A-Z0-9]{1,5}\b/g;

function countOf(text: string, pattern: RegExp): number {
  return (text.match(pattern) ?? []).length;
}

/**
 * 判定一段文字的語言。
 *
 * `mixed` 專指「中英文都佔實質比例」，通常是目錄條目或表格儲存格這類
 * 把兩種語言黏在一起的內容——它們需要再拆分，不能直接當成一個單元。
 */
export function classify(text: string): Language {
  const stripped = text.replace(ACRONYM, ' ');
  const cjk = countOf(stripped, CJK_GLOBAL);
  const latin = countOf(stripped, LATIN_GLOBAL);

  if (cjk === 0 && latin === 0) return 'none';
  if (cjk === 0) return 'en';
  if (latin === 0) return 'zh';

  const total = cjk + latin;
  /*
   * 兩種語言都達到一成五才算雙語；低於此視為「某語言夾雜少量外來詞」。
   *
   * 門檻不能再高：像 `Leave Type假別` 這種表頭，中文只佔 2/11 ≈ 18%，
   * 設成兩成就會被判成純英文，整個表頭不做拆分、中文側全空。
   * 也不能再低：純英文句子裡偶爾出現一兩個中文字會被誤判為雙語而遭切半。
   */
  const bilingual = cjk / total >= 0.15 && latin / total >= 0.15;
  if (bilingual) return 'mixed';
  return cjk > latin ? 'zh' : 'en';
}

export interface Bilingual {
  en: string;
  zh: string;
}

/**
 * 把中英相連的一段文字拆成兩半。
 *
 * 以「第一個中文字」為界：本手冊一律英文在前、中文在後，因此該位置之前是英文、
 * 之後是中文。中文在前（封面、少數標題）時英文側會是空字串，仍然正確。
 *
 * **已知限制**：若同一段裡中英交替出現多次（英→中→英→中），這個切法只會切第一刀。
 * 解析器會把這種情況計入報告的 `suspectSplits`，不靜默吞掉——實測中這類情形
 * 集中在目錄與少數標題，正文與表格的儲存格都是「整段英文接整段中文」。
 */
export function splitBilingual(text: string): Bilingual {
  const index = text.search(CJK);
  if (index < 0) return { en: text.trim(), zh: '' };
  if (index === 0) return { en: '', zh: text.trim() };

  const en = text.slice(0, index).trim();
  /*
   * 英文側沒有任何字母時，它不是英文，而是中文句子自己的開頭。
   *
   * 「2006年開展『偏鄉學童助學計畫』…」這種句子若按第一個中文字切，
   * 會得到 en="2006"、zh="年開展…"——年份被劈走，兩側都失去意義，
   * 而且這段中文從此配不上它真正的英文對譯。
   */
  if (!/[A-Za-z]/.test(en)) return { en: '', zh: text.trim() };

  return { en, zh: text.slice(index).trim() };
}

/**
 * 把多行的雙語文字逐行配對。
 *
 * 手冊裡有整段由換行堆起來的標題清單（例如 CSR 條款：
 * `Business Integrity ⏎ 誠信經營 ⏎ Disclosure of Information ⏎ 資訊公開 ⏎ …`）。
 * 對這種內容做「第一個中文字一刀兩段」，會把第一行之後的所有行全部塞進中文側，
 * 於是英文側只剩一行、中文側混著十幾行中英文。逐行配對才還原得了原意。
 */
export function splitBilingualLines(text: string): Bilingual[] {
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const pairs: Bilingual[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const kind = classify(line);

    if (kind === 'mixed') {
      pairs.push(splitBilingual(line));
      continue;
    }
    if (kind === 'en' && classify(lines[i + 1] ?? '') === 'zh') {
      pairs.push({ en: line, zh: lines[i + 1] });
      i += 1;
      continue;
    }
    if (kind === 'none') continue;
    pairs.push(kind === 'en' ? { en: line, zh: '' } : { en: '', zh: line });
  }

  return pairs;
}

/**
 * 拆分後是否可疑。
 *
 * 英文側仍殘留中文、或中文側仍有成串的英文單字（縮寫除外），代表這一段
 * 不是單純的「英文接中文」，拆出來的兩半都不可信。
 */
export function isSuspectSplit(parts: Bilingual): boolean {
  if (parts.en !== '' && CJK.test(parts.en)) return true;
  const zhLatin = parts.zh.replace(ACRONYM, ' ');
  // 中文側出現三個以上連續的英文單字，通常代表交替而非一刀兩段
  return /[A-Za-z]+(\s+[A-Za-z]+){2,}/.test(zhLatin);
}

/** 問句語言的偵測。檢索時用它決定比對哪一邊的向量。 */
export function detectQueryLanguage(text: string): 'en' | 'zh' {
  return CJK.test(text) ? 'zh' : 'en';
}
