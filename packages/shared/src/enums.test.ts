import { describe, expect, it } from 'vitest';
import {
  ApprovalStepStatus,
  AttendanceStatus,
  BalanceTransactionType,
  CLOSED_REQUEST_STATUSES,
  CompensationType,
  LeaveTypeCode,
  Locale,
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

  it('支援的語系為繁體中文與英文', () => {
    expect(SUPPORTED_LOCALES).toEqual([Locale.ZH_TW, Locale.EN]);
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
