import { describe, expect, it } from 'vitest';
import { applyRedactions, findResidual, scanIdentifiers, type RedactionRule } from './redact';

// 測試用的假實體，不使用任何真實公司或人名
const rules: RedactionRule[] = [
  { find: 'Acme Precision Industry Co., Ltd.', replace: 'the Company' },
  { find: 'Acme', replace: 'the Company' },
  { find: '艾克公司', replace: '本公司' },
  { find: '王大明', replace: '創辦人' },
];

describe('applyRedactions', () => {
  it('長的規則先套用，避免短規則把長詞切剩殘骸', () => {
    /*
     * 若先命中 `Acme`，剩下的 `Precision Industry Co., Ltd.` 會原封不動留著，
     * 看起來像已經處理過，實際上公司仍然可辨識。
     */
    expect(applyRedactions('Acme Precision Industry Co., Ltd. is listed.', rules)).toBe(
      'the Company is listed.',
    );
  });

  it('保留職稱、只替換人名', () => {
    expect(applyRedactions('創辦人王大明於 1974 年創立', rules)).toBe('創辦人創辦人於 1974 年創立');
    expect(applyRedactions('王大明先生創立了艾克公司', rules)).toBe('創辦人先生創立了本公司');
  });

  it('大小寫不敏感', () => {
    expect(applyRedactions('ACME and acme', rules)).toBe('the Company and the Company');
  });
});

describe('findResidual', () => {
  it('替換乾淨時回報空清單', () => {
    expect(findResidual(applyRedactions('Acme 與艾克公司', rules), rules)).toEqual([]);
  });

  it('仍有殘留時指出是哪個詞', () => {
    const residual = findResidual('Acme still here', rules);
    expect(residual.map((r) => r.term)).toContain('Acme');
  });
});

describe('scanIdentifiers', () => {
  it('揪出規則清單想不到的網域與網址', () => {
    // 規則寫的是有空格的公司名，擋不住網址裡的連寫網域——這正是漏網的典型
    const found = scanIdentifiers('詳見 https://www.acme.com/csr 或來信 hr@acme.com');
    expect(found.map((f) => f.kind)).toEqual(
      expect.arrayContaining(['網址', '電子郵件', '疑似網域']),
    );
  });

  it('不把刻意替換後的 example.com 當成殘留', () => {
    expect(scanIdentifiers('https://www.example.com/csr')).toEqual([]);
  });

  it('乾淨的文字不產生誤報', () => {
    expect(scanIdentifiers('員工每年享有 12 天事假。')).toEqual([]);
  });
});

describe('redactAll 的欄位涵蓋範圍', () => {
  it('章節路徑與欄位名稱也要去識別化，不只 en / zh', async () => {
    /*
     * 只洗 en/zh 時，含公司名的標題會以 sectionPath 的形式留在輸出裡——
     * 這是逐欄位處理必然會犯的錯，實際也發生過（units.json 的章節路徑帶著公司網址）。
     */
    const { redactAll } = await import('./redact');
    const { units } = redactAll(
      [
        {
          en: 'Acme policy',
          zh: '艾克公司政策',
          sectionPath: ['Acme 總則', '艾克公司守則'],
          columns: ['Acme 欄位'],
        },
      ],
      { rules },
    );
    expect(JSON.stringify(units)).not.toContain('Acme');
    expect(JSON.stringify(units)).not.toContain('艾克公司');
    expect(units[0].sectionPath).toEqual(['the Company 總則', '本公司守則']);
    expect(units[0].columns).toEqual(['the Company 欄位']);
  });

  it('報告不得以規則原文當 key', async () => {
    // 報告會寫進對外展示的輸出目錄；用原文當 key 等於把識別資訊再列一遍
    const { redactAll } = await import('./redact');
    const { report } = redactAll([{ en: 'Acme', zh: '艾克公司' }], { rules });
    expect(JSON.stringify(report)).not.toContain('Acme');
    expect(JSON.stringify(report)).not.toContain('艾克公司');
    expect(report.hits.every((h) => h.rule.includes('•'))).toBe(true);
  });
});
