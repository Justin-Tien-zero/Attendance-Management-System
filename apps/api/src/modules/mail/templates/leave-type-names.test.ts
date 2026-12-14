import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { SUPPORTED_LOCALES } from '@ams/shared';
import { describe, expect, it } from 'vitest';
import { LEAVE_TYPE_NAMES, leaveTypeDisplayName } from './leave-type-names';

/** 前端字典中的假別名稱。郵件與畫面必須用同一個名字稱呼同一種假。 */
function webLeaveTypeNames(locale: string): Record<string, string> {
  const file = resolve(__dirname, '../../../../../web/src/i18n/locales', locale, 'leave.json');
  return (JSON.parse(readFileSync(file, 'utf8')) as { type: Record<string, string> }).type;
}

describe('郵件中的假別名稱', () => {
  it.each(SUPPORTED_LOCALES)('%s 的對照表與前端字典完全一致', (locale) => {
    expect(LEAVE_TYPE_NAMES[locale]).toEqual(webLeaveTypeNames(locale));
  });

  it('內建假別依收件者語系顯示名稱，而非代碼', () => {
    expect(leaveTypeDisplayName('personal', null, 'zh-TW')).toBe('事假');
    expect(leaveTypeDisplayName('personal', null, 'en')).toBe('Personal leave');
    expect(leaveTypeDisplayName('personal', null, 'ja')).toBe('私用休暇');
  });

  it('自訂假別以管理者輸入的名稱顯示，不翻譯', () => {
    expect(leaveTypeDisplayName('company_trip', '員工旅遊假', 'ja')).toBe('員工旅遊假');
  });

  it('未知代碼原樣顯示', () => {
    expect(leaveTypeDisplayName('unknown_code', null, 'en')).toBe('unknown_code');
  });
});
