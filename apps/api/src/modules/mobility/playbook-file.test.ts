import { describe, expect, it } from 'vitest';
import { parsePlaybookFile } from './playbook-file';

const VALID = `
origin: TW
host: JP
effectiveFrom: 2027-01-01
steps:
  - code: jp.moving_in
    anchor: arrival
    offset: { value: 14, unit: day }
    appliesTo: [self, spouse]
    scope: household
    deadline: statutory
    owner: assignee
    legalBasis: 住民基本台帳法 第30条の46
    texts:
      zh-TW: { title: 轉入申報 }
      en: { title: Moving-in notification }
      ja: { title: 転入届 }
`;

describe('parsePlaybookFile', () => {
  it('解析合法的檔案，未填的布林欄位與相依有預設值', () => {
    const result = parsePlaybookFile(VALID);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const step = result.file.steps[0]!;
    expect(step.requiresEvidence).toBe(false);
    expect(step.needsReview).toBe(false);
    expect(step.dependsOn).toEqual([]);
  });

  it('生效日解析後仍是字串，不會被轉成 Date', () => {
    const result = parsePlaybookFile(VALID);
    expect(result.ok && result.file.effectiveFrom).toBe('2027-01-01');
  });

  it('NO 這類國家代碼不會被轉成布林值', () => {
    const result = parsePlaybookFile(VALID.replace('host: JP', 'host: NO'));
    expect(result.ok && result.file.host).toBe('NO');
  });

  it('未知欄位被拒絕並指出路徑', () => {
    const result = parsePlaybookFile(
      VALID.replace('owner: assignee', 'owner: assignee\n    passportNo: X1'),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.map((e) => e.path)).toContain('steps.0');
  });

  it('不合法的列舉值被拒絕', () => {
    const result = parsePlaybookFile(VALID.replace('unit: day', 'unit: week'));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors[0]!.path).toBe('steps.0.offset.unit');
  });

  it('偏移量必須是整數', () => {
    expect(parsePlaybookFile(VALID.replace('value: 14', 'value: 1.5')).ok).toBe(false);
  });

  it('YAML 語法錯誤回報為單一錯誤而非拋出', () => {
    const result = parsePlaybookFile('origin: [TW');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]!.path).toBe('');
  });
});
