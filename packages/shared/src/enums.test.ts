import { describe, expect, it } from 'vitest';
import {
  ApprovalStepStatus,
  AttendanceStatus,
  BalanceTransactionType,
  CLOSED_REQUEST_STATUSES,
  CompensationType,
  FALLBACK_LOCALE,
  LeaveTypeCode,
  Locale,
  localeFromLanguageTag,
  RequestStatus,
  Role,
  SUPPORTED_LOCALES,
  SYSTEM_LEAVE_TYPE_CODES,
  UserStatus,
} from './enums';

/** 蒐集所有列舉物件，逐一檢查代碼格式與唯一性。 */
const enums = {
  Role,
  UserStatus,
  Locale,
  AttendanceStatus,
  RequestStatus,
  ApprovalStepStatus,
  LeaveTypeCode,
  CompensationType,
  BalanceTransactionType,
};

describe('列舉代碼', () => {
  it.each(Object.entries(enums))('%s 的代碼值沒有重複', (_name, obj) => {
    const values = Object.values(obj);
    expect(new Set(values).size).toBe(values.length);
  });

  it('角色只有管理者與一般使用者兩種', () => {
    expect(Object.values(Role)).toEqual(['admin', 'employee']);
  });

  it('支援的語系為繁體中文、英文與日文', () => {
    expect(SUPPORTED_LOCALES).toEqual([Locale.ZH_TW, Locale.EN, Locale.JA]);
  });

  it('內建假別共九種', () => {
    expect(SYSTEM_LEAVE_TYPE_CODES).toHaveLength(9);
    expect(SYSTEM_LEAVE_TYPE_CODES).toContain(LeaveTypeCode.ANNUAL);
    expect(SYSTEM_LEAVE_TYPE_CODES).toContain(LeaveTypeCode.COMP_OFF);
  });

  it('額度異動類型涵蓋七種情境', () => {
    expect(Object.values(BalanceTransactionType)).toHaveLength(7);
  });

  it('已結案狀態不含待簽核', () => {
    expect(CLOSED_REQUEST_STATUSES).not.toContain(RequestStatus.PENDING);
    expect(CLOSED_REQUEST_STATUSES).toContain(RequestStatus.APPROVED);
    expect(CLOSED_REQUEST_STATUSES).toContain(RequestStatus.REJECTED);
  });

  it('出勤狀態涵蓋遲到早退與兩者兼具', () => {
    expect(AttendanceStatus.LATE_AND_EARLY_LEAVE).toBe('late_and_early_leave');
  });

  it('使用者狀態涵蓋在職、停用與離職', () => {
    expect(Object.values(UserStatus)).toEqual(['active', 'suspended', 'resigned']);
  });

  it('加班補償方式為轉補休或領加班費', () => {
    expect(Object.values(CompensationType)).toEqual(['comp_off', 'payment']);
  });
});

describe('localeFromLanguageTag', () => {
  it('zh 開頭一律對應繁體中文', () => {
    expect(localeFromLanguageTag('zh-TW')).toBe('zh-TW');
    expect(localeFromLanguageTag('zh-CN')).toBe('zh-TW');
    expect(localeFromLanguageTag('zh-Hant-TW')).toBe('zh-TW');
  });

  it('ja 開頭對應日文，不論是否帶地區碼', () => {
    expect(localeFromLanguageTag('ja')).toBe('ja');
    expect(localeFromLanguageTag('ja-JP')).toBe('ja');
    expect(localeFromLanguageTag('JA-jp')).toBe('ja');
  });

  it('其餘不支援的語言對應英文', () => {
    expect(localeFromLanguageTag('en-US')).toBe('en');
    expect(localeFromLanguageTag('ko-KR')).toBe('en');
    expect(localeFromLanguageTag('fr')).toBe('en');
  });

  it('沒有語言資訊時退回系統預設語系', () => {
    expect(localeFromLanguageTag('')).toBe(FALLBACK_LOCALE);
    expect(localeFromLanguageTag('   ')).toBe(FALLBACK_LOCALE);
    expect(localeFromLanguageTag(null)).toBe(FALLBACK_LOCALE);
    expect(localeFromLanguageTag(undefined)).toBe(FALLBACK_LOCALE);
  });
});
