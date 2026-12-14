import { describe, expect, it } from 'vitest';
import {
  answerLanguageOk,
  buildCanonical,
  cjkRatio,
  countFacts,
  formatRate,
  judge,
  kanaRatio,
  normalizeExpected,
  normalizeSection,
  summarize,
  type EvalQuestion,
  type ScoredQuestion,
} from './eval-score';

/**
 * 計分判準的測試。
 *
 * 這一層寫錯的代價特別高：整輪付費執行會回報出一組看起來像結論、
 * 實際上是 bug 的數字，而且不會有任何徵兆。
 */

const CHUNKS = [
  { chapter: '人力資源政策篇', sectionEn: 'Leave Policy', sectionZh: '休假政策' },
  { chapter: '人力資源政策篇', sectionEn: 'Income Tax', sectionZh: '所得稅稅率' },
  // 中文側缺漏的區塊：正規化鍵退回英文
  { chapter: '人力資源政策篇', sectionEn: 'Professional Tax', sectionZh: '' },
];

const question = (overrides: Partial<EvalQuestion> = {}): EvalQuestion => ({
  id: 'zh-01',
  lang: 'zh',
  category: 'narrative',
  question: '病假要什麼證明？',
  expectedSection: '人力資源政策篇 › 休假政策',
  ...overrides,
});

describe('章節正規化', () => {
  const canonical = buildCanonical(CHUNKS);

  it('中英兩種寫法對應到同一個鍵', () => {
    // 英文題的引用是英文小節名，不正規化的話比對會全部落空
    const fromZh = normalizeSection(canonical, '人力資源政策篇', '休假政策');
    const fromEn = normalizeSection(canonical, '人力資源政策篇', 'Leave Policy');
    expect(fromEn).toBe(fromZh);
    expect(fromZh).toBe('人力資源政策篇 › 休假政策');
  });

  it('評估集寫英文章節時也對得上', () => {
    expect(normalizeExpected(canonical, '人力資源政策篇 › Income Tax')).toBe(
      '人力資源政策篇 › 所得稅稅率',
    );
  });

  it('中文側缺漏時以英文為正規鍵', () => {
    expect(normalizeSection(canonical, '人力資源政策篇', 'Professional Tax')).toBe(
      '人力資源政策篇 › Professional Tax',
    );
  });

  it('查不到對照時回傳原值，不靜默當成命中', () => {
    // 寧可報成未命中讓人去查，也不要讓一個不存在的章節看起來是對的
    expect(normalizeSection(canonical, '不存在的篇', '不存在的節')).toBe('不存在的篇 › 不存在的節');
  });

  it('沒有期望章節時回傳 null', () => {
    expect(normalizeExpected(canonical, null)).toBeNull();
  });
});

describe('作答語言判定', () => {
  it('中文答案夾雜英文術語仍視為中文', () => {
    // ESIC、PF、Rs. 這類術語本來就不翻譯
    expect(answerLanguageOk('員工須加入 ESIC，雇主提撥 PF 至該帳戶。', 'zh')).toBe(true);
  });

  it('英文答案視為英文', () => {
    expect(answerLanguageOk('A medical certificate is required for sick leave.', 'en')).toBe(true);
  });

  it('中文題卻以英文作答會被抓到', () => {
    // 這正是 locale 欄位看不出來的那種錯
    expect(answerLanguageOk('A medical certificate is required.', 'zh')).toBe(false);
  });

  it('英文題卻以中文作答會被抓到', () => {
    expect(answerLanguageOk('病假連續三天以上須檢附醫師證明。', 'en')).toBe(false);
  });

  it('日文答案視為日文，即使法規用語多為漢字', () => {
    expect(answerLanguageOk('3日を超える病気休暇には、医師の診断書が必要です。', 'ja')).toBe(true);
  });

  it('日文題卻以中文作答會被抓到', () => {
    // 全漢字的日文問句被判為中文時（R2），答案會是中文——這條要能量出來
    expect(answerLanguageOk('病假連續三天以上須檢附醫師證明。', 'ja')).toBe(false);
  });

  it('中文題卻以日文作答會被抓到', () => {
    // 只看漢字佔比的話，這句會被誤認為中文
    expect(answerLanguageOk('病気休暇には医師の証明書が必要です。', 'zh')).toBe(false);
  });

  it('英文題卻以日文作答會被抓到', () => {
    // 假名不在漢字範圍內，只看漢字佔比會漏掉
    expect(answerLanguageOk('ボーナスはありません。', 'en')).toBe(false);
  });

  it('數字與標點不影響判定', () => {
    expect(cjkRatio('2,50,001 — 5,00,000 (20%)')).toBe(0);
    expect(kanaRatio('2,50,001 — 5,00,000 (20%)')).toBe(0);
  });

  it('空字串不會除以零', () => {
    expect(cjkRatio('')).toBe(0);
    expect(cjkRatio('   ')).toBe(0);
  });
});

describe('關鍵事實比對', () => {
  it('忽略千分位與空白', () => {
    // 手冊寫 2,50,000，模型可能輸出 250000
    expect(countFacts('免稅額為 250000 盧比。', ['2,50,000'])).toBe(1);
  });

  it('大小寫不影響', () => {
    expect(countFacts('A Medical Certificate is required.', ['medical certificate'])).toBe(1);
  });

  it('沒有期望事實時回傳 0', () => {
    expect(countFacts('任何答案', undefined)).toBe(0);
    expect(countFacts('任何答案', [])).toBe(0);
  });

  it('只算出現的那幾項', () => {
    expect(countFacts('12 天', ['12', '3'])).toBe(1);
  });
});

describe('單題判定', () => {
  const ok = {
    grounded: true,
    citationCount: 1,
    cited: true,
    retrieved: true,
    languageOk: true,
    factsFound: 1,
  };

  it('引用到期望章節且語言正確即通過', () => {
    expect(judge({ question: question(), ...ok })).toEqual({ pass: true, reason: '命中' });
  });

  it('區分「檢索未命中」與「檢索到但未引用」', () => {
    // 兩者的修法完全不同：前者要改切塊或嵌入，後者要改提示詞
    expect(judge({ question: question(), ...ok, cited: false, retrieved: true }).reason).toBe(
      '檢索到但未引用',
    );
    expect(judge({ question: question(), ...ok, cited: false, retrieved: false }).reason).toBe(
      '檢索未命中',
    );
  });

  it('誤拒答單獨標示', () => {
    // 使用者會因此以為手冊沒有這條規定，比答錯更傷
    const r = judge({ question: question(), ...ok, grounded: false, cited: false });
    expect(r).toEqual({ pass: false, reason: '誤拒答' });
  });

  it('章節命中但關鍵事實未出現時不算通過', () => {
    const q = question({ expectedFacts: ['30'] });
    expect(judge({ question: q, ...ok, factsFound: 0 })).toEqual({
      pass: false,
      reason: '命中但關鍵事實未出現',
    });
  });

  it('沒有期望事實時不檢查事實', () => {
    expect(judge({ question: question(), ...ok, factsFound: 0 }).pass).toBe(true);
  });

  it('作答語言錯誤不算通過', () => {
    expect(judge({ question: question(), ...ok, languageOk: false }).reason).toBe('作答語言錯誤');
  });

  describe('拒答題', () => {
    const absent = question({ category: 'absent', expectedSection: null, mustRefuse: true });

    it('確實拒答即通過', () => {
      const r = judge({
        question: absent,
        grounded: false,
        citationCount: 0,
        cited: null,
        retrieved: null,
        languageOk: true,
        factsFound: 0,
      });
      expect(r).toEqual({ pass: true, reason: '拒答正確' });
    });

    it('應拒答卻作答了', () => {
      const r = judge({
        question: absent,
        grounded: true,
        citationCount: 2,
        cited: null,
        retrieved: null,
        languageOk: true,
        factsFound: 0,
      });
      expect(r).toEqual({ pass: false, reason: '應拒答卻作答了' });
    });

    it('拒答卻附了來源也不算通過', () => {
      // 更隱蔽的錯：使用者會以為真有出處可查
      const r = judge({
        question: absent,
        grounded: false,
        citationCount: 1,
        cited: null,
        retrieved: null,
        languageOk: true,
        factsFound: 0,
      });
      expect(r).toEqual({ pass: false, reason: '拒答卻附了來源' });
    });
  });
});

describe('彙總', () => {
  const row = (o: Partial<ScoredQuestion> = {}): ScoredQuestion => ({
    category: 'narrative',
    lang: 'zh',
    retrieved: true,
    cited: true,
    grounded: true,
    languageOk: true,
    pass: true,
    ...o,
  });

  it('拒答題不計入檢索與引用命中率', () => {
    // 拒答題本來就沒有期望章節，計入分母會把命中率壓低到看不懂
    const results = [
      row(),
      row({ category: 'absent', retrieved: null, cited: null, grounded: false }),
    ];
    const s = summarize(results);
    expect(s.citationHitRate).toBe(1);
    expect(s.retrievalHitRate).toBe(1);
    expect(s.refusalAccuracy).toBe(1);
  });

  it('誤拒答率只看可答題', () => {
    const results = [
      row(),
      row({ grounded: false, pass: false }),
      row({ category: 'absent', retrieved: null, cited: null, grounded: false }),
    ];
    expect(summarize(results).falseRefusalRate).toBe(0.5);
  });

  it('沒有拒答題時回傳 null 而非 0', () => {
    // 「沒有這類題目」與「全錯」是兩回事，不能都顯示 0%
    expect(summarize([row()]).refusalAccuracy).toBeNull();
  });

  it('語言正確率涵蓋全部題目', () => {
    const results = [row(), row({ languageOk: false, pass: false })];
    expect(summarize(results).languageAccuracy).toBe(0.5);
  });
});

describe('百分比呈現', () => {
  it('分母為零時顯示為破折號', () => {
    expect(formatRate(0, 0)).toBe('—');
  });

  it('附上原始分子分母', () => {
    expect(formatRate(3, 4)).toBe('75%（3/4）');
  });
});
