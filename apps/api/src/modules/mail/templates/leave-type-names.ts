import type { LeaveTypeCode, Locale } from '@ams/shared';

/**
 * 系統內建假別在郵件中的顯示名稱。
 *
 * 資料庫只存代碼，畫面上的名稱由前端字典產生；郵件在伺服端渲染，拿不到前端字典，
 * 所以這裡另存一份。內容必須與前端 `locales/<語系>/leave.json` 的 `type` 完全一致，
 * 由 leave-type-names.test.ts 比對兩邊，任一邊改了另一邊沒跟上就會失敗。
 */
export const LEAVE_TYPE_NAMES: Record<Locale, Record<LeaveTypeCode, string>> = {
  'zh-TW': {
    annual: '特休',
    comp_off: '補休',
    personal: '事假',
    sick: '病假',
    marriage: '婚假',
    bereavement: '喪假',
    maternity: '產假',
    paternity: '陪產假',
    official: '公假',
  },
  en: {
    annual: 'Annual leave',
    comp_off: 'Compensatory leave',
    personal: 'Personal leave',
    sick: 'Sick leave',
    marriage: 'Marriage leave',
    bereavement: 'Bereavement leave',
    maternity: 'Maternity leave',
    paternity: 'Paternity leave',
    official: 'Official leave',
  },
  ja: {
    annual: '年次有給休暇',
    comp_off: '残業振替休暇',
    personal: '私用休暇',
    sick: '病気休暇',
    marriage: '結婚休暇',
    bereavement: '忌引休暇',
    maternity: '出産休暇',
    paternity: '配偶者出産休暇',
    official: '公用休暇',
  },
};

/**
 * 假別的郵件顯示名稱。規則與前端的 leaveTypeLabel 相同：
 * 管理者自訂的假別以 customName 顯示（使用者輸入的資料，不翻譯），
 * 內建假別依收件者語系查表；查不到的代碼原樣顯示，至少不會讓信件缺欄位。
 */
export function leaveTypeDisplayName(
  code: string,
  customName: string | null,
  locale: Locale,
): string {
  if (customName) return customName;
  const names: Record<string, string> = LEAVE_TYPE_NAMES[locale];
  return names[code] ?? code;
}
