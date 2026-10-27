import { describe, expect, it } from 'vitest';
import { classify, isSuspectSplit, splitBilingual } from './language';

describe('classify', () => {
  it('分辨純英文與純中文', () => {
    expect(classify('Employees are entitled to 12 days of paid leave.')).toBe('en');
    expect(classify('每年提供12天休假，分為上半年6天和下半年6天。')).toBe('zh');
  });

  it('把夾帶英文縮寫的中文判為中文，而非雙語', () => {
    /*
     * 這是整份手冊最常見的形態：ESIC、LWF、TDS、INR 等縮寫密集出現在中文句子裡。
     * 若按字母比例硬算，這類句子會被判成 mixed 而送去做中英拆分，
     * 結果是把一個完整的中文段落從中間切成兩半。
     */
    expect(classify('雇員國家保險(ESIC)')).toBe('zh');
    expect(classify('參加ESI的員工可享有ESIC診所的福利。')).toBe('zh');
    expect(classify('員工應繳納INR 20，僱主應繳納INR 40。')).toBe('zh');
  });

  it('把中英各佔實質比例的內容判為 mixed', () => {
    expect(classify('Company Introduction公司介紹篇')).toBe('mixed');
    expect(classify('Leave Type假別')).toBe('mixed');
  });

  it('沒有任何文字時回報 none', () => {
    expect(classify('124')).toBe('none');
    expect(classify('  ')).toBe('none');
  });
});

describe('splitBilingual', () => {
  it('以第一個中文字為界切開相連的中英文', () => {
    expect(splitBilingual('Casual leave事假')).toEqual({ en: 'Casual leave', zh: '事假' });
    expect(splitBilingual('Eligibility 資格')).toEqual({ en: 'Eligibility', zh: '資格' });
  });

  it('英文段接中文段時整段切開', () => {
    const parts = splitBilingual('Employees get 12 days.每年提供12天休假。');
    expect(parts.en).toBe('Employees get 12 days.');
    expect(parts.zh).toBe('每年提供12天休假。');
  });

  it('只有單一語言時另一側為空字串', () => {
    expect(splitBilingual('Gratuity')).toEqual({ en: 'Gratuity', zh: '' });
    expect(splitBilingual('離職慰勞金')).toEqual({ en: '', zh: '離職慰勞金' });
  });
});

describe('isSuspectSplit', () => {
  it('英文側殘留中文時判為可疑', () => {
    expect(isSuspectSplit({ en: 'Leave 假別 Type', zh: '條件' })).toBe(true);
  });

  it('中文側出現成串英文單字時判為可疑', () => {
    // 中英交替出現多次，一刀兩段的切法不成立
    expect(isSuspectSplit({ en: 'Leave', zh: '假別 must be approved by manager' })).toBe(true);
  });

  it('中文側只夾帶縮寫時不算可疑', () => {
    expect(
      isSuspectSplit({ en: 'Social Insurance', zh: '參加ESI的員工可享有ESIC診所的福利' }),
    ).toBe(false);
  });

  it('乾淨的切分不算可疑', () => {
    expect(isSuspectSplit({ en: 'Casual leave', zh: '事假' })).toBe(false);
  });
});
