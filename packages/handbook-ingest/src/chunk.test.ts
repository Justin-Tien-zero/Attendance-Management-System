import { describe, expect, it } from 'vitest';
import { buildChunks, estimateTokens } from './chunk';
import type { Unit } from './units';

let seq = 0;
const unit = (partial: Partial<Unit>): Unit => ({
  index: seq++,
  kind: 'text',
  en: '',
  zh: '',
  sectionPath: ['測試篇', 'Section'],
  ...partial,
});

const long = (word: string, times: number): string => Array(times).fill(word).join(' ');

describe('buildChunks', () => {
  it('標題不單獨成塊，而是成為區塊的小節名', () => {
    // 標題中位數只有 9 tokens，單獨檢索出來答不了任何問題
    seq = 0;
    const chunks = buildChunks([
      unit({ kind: 'heading', en: 'Leave Policy', zh: '休假政策' }),
      unit({ en: 'Employees get 12 days.', zh: '每年 12 天。' }),
    ]);
    expect(chunks).toHaveLength(1);
    expect(chunks[0].section).toEqual({ en: 'Leave Policy', zh: '休假政策' });
    expect(chunks[0].zh).toBe('每年 12 天。');
  });

  it('把章節脈絡織進向量文字，讓數值列脫離表格也找得到', () => {
    seq = 0;
    const [chunk] = buildChunks([
      unit({
        kind: 'table-row',
        en: 'Up to 21000 | Nil',
        zh: '',
        columns: ['Monthly salary', 'PT deduction'],
        sectionPath: ['人力資源政策篇', '薪資組成'],
      }),
    ]);
    // 欄位名織入後，`Up to 21000 | Nil` 才成為看得懂的事實
    expect(chunk.en).toBe('Monthly salary：Up to 21000；PT deduction：Nil');
    expect(chunk.embed.en).toContain('人力資源政策篇 › 薪資組成');
  });

  it('中文側過於單薄時，中文向量補入英文內容', () => {
    /*
     * 稅率、級距這類資料只存在於英文側。只用中文碎片建向量，
     * 中文問句會檢索到一塊沒有答案的內容——比檢索不到更難察覺。
     */
    seq = 0;
    const [chunk] = buildChunks([
      unit({
        en: long('Taxable income 250001 to 500000 is taxed at 5 percent.', 6),
        zh: '附加稅。',
      }),
    ]);
    expect(chunk.zhThin).toBe(true);
    expect(chunk.embed.zh).toContain('Taxable income');
    // 原始欄位仍忠實保留，補英文只發生在向量文字上
    expect(chunk.zh).toBe('附加稅。');
  });

  it('過小的尾巴併回前一塊，不留下孤兒', () => {
    // 門檻是硬切的，最後一塊常只是剛好跨過界的一句話
    seq = 0;
    const chunks = buildChunks([
      unit({ en: long('policy detail', 160), zh: '' }),
      unit({ en: 'Self harm.', zh: '自殘。' }),
    ]);
    expect(chunks).toHaveLength(1);
    expect(chunks[0].zh).toContain('自殘。');
  });

  it('同一小節超過目標大小時切成多塊，切點落在單元邊界', () => {
    seq = 0;
    const chunks = buildChunks([
      unit({ en: long('alpha', 500), zh: '' }),
      unit({ en: long('beta', 500), zh: '' }),
    ]);
    expect(chunks.length).toBeGreaterThan(1);
    // 不得從單元中間切開
    for (const c of chunks) expect(c.unitIndices.length).toBeGreaterThan(0);
    expect(chunks.flatMap((c) => c.unitIndices)).toEqual([0, 1]);
  });

  it('不同小節不會被併進同一塊', () => {
    seq = 0;
    const chunks = buildChunks([
      unit({ en: 'A', zh: '甲', sectionPath: ['測試篇', 'One'] }),
      unit({ en: 'B', zh: '乙', sectionPath: ['測試篇', 'Two'] }),
    ]);
    expect(chunks).toHaveLength(2);
  });
});

describe('estimateTokens', () => {
  it('中文與英文採不同的字元密度', () => {
    expect(estimateTokens('每年提供12天休假')).toBeGreaterThan(0);
    expect(estimateTokens('aaaa')).toBe(1);
  });
});
