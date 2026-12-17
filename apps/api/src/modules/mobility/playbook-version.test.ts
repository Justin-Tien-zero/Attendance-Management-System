import { describe, expect, it } from 'vitest';
import { selectVersionOn } from './playbook-version';

// 刻意不依生效日排序，確認選用不依賴輸入順序
const VERSIONS = [
  { id: 'v2', effectiveFrom: '2027-07-01' },
  { id: 'v1', effectiveFrom: '2027-01-01' },
];

describe('selectVersionOn', () => {
  it('依日期選用版本：取生效日不晚於該日者中最晚的一個', () => {
    expect(selectVersionOn(VERSIONS, '2027-06-30')?.id).toBe('v1');
  });

  it('生效日當天即適用新版本', () => {
    expect(selectVersionOn(VERSIONS, '2027-07-01')?.id).toBe('v2');
  });

  it('早於所有版本時沒有適用的版本', () => {
    expect(selectVersionOn(VERSIONS, '2026-12-31')).toBeNull();
  });

  it('沒有任何版本時沒有適用的版本', () => {
    expect(selectVersionOn([], '2027-01-01')).toBeNull();
  });
});
