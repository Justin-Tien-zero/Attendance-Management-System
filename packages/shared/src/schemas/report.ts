import { z } from 'zod';
import { type AttendanceStatus } from '../enums';
import {
  booleanQuerySchema,
  idSchema,
  isoDateSchema,
  localeSchema,
  paginationQuerySchema,
  yearMonthQuerySchema,
} from './common';

/** 月度報表查詢。 */
export const monthlyReportQuerySchema = yearMonthQuerySchema.extend({
  userId: idSchema.optional(),
});
export type MonthlyReportQuery = z.infer<typeof monthlyReportQuerySchema>;

export const departmentReportQuerySchema = yearMonthQuerySchema.extend({
  departmentId: idSchema.optional(),
  includeInactive: booleanQuerySchema.default(false),
  sortBy: z
    .enum([
      'userName',
      'expectedDays',
      'attendedDays',
      'workMinutes',
      'lateCount',
      'earlyLeaveCount',
      'missingPunchDays',
      'absentDays',
      'correctedDays',
      'leaveMinutes',
      'overtimeMinutes',
    ])
    .default('userName'),
  sortOrder: z.enum(['asc', 'desc']).default('asc'),
});
export type DepartmentReportQuery = z.infer<typeof departmentReportQuerySchema>;

/** 月度出勤摘要。 */
export interface AttendanceSummary {
  userId: string;
  userName: string;
  employeeNo: string;
  departmentName: string | null;
  expectedDays: number;
  attendedDays: number;
  workMinutes: number;
  lateCount: number;
  lateMinutes: number;
  earlyLeaveCount: number;
  earlyLeaveMinutes: number;
  missingPunchDays: number;
  absentDays: number;
  /** 經已核准的補卡申請寫入時間的日數。該日狀態已轉正常，仍計入此數 */
  correctedDays: number;
  /** 依假別彙總的請假時數 */
  leaveMinutesByType: Record<string, number>;
  leaveMinutes: number;
  overtimeMinutes: number;
  overtimeCompOffMinutes: number;
  overtimePaymentMinutes: number;
}

/** 月度逐日明細。 */
export interface DailyAttendanceRow {
  date: string;
  isWorkingDay: boolean;
  holidayName: string | null;
  clockInAt: string | null;
  clockOutAt: string | null;
  workMinutes: number | null;
  /** 無打卡且無假單的工作日為推導出的缺勤，此時為 absent */
  status: AttendanceStatus | 'absent';
  /** 該日的時間是否由已核准的補卡申請寫入 */
  isCorrected: boolean;
  leaveTypeCode: string | null;
  leaveMinutes: number | null;
  leaveRequestId: string | null;
  overtimeMinutes: number | null;
  overtimeRequestId: string | null;
}

export interface MonthlyReport {
  year: number;
  month: number;
  summary: AttendanceSummary;
  days: DailyAttendanceRow[];
}

/** 異常出勤清單。 */
export const anomalyQuerySchema = paginationQuerySchema.extend({
  from: isoDateSchema,
  to: isoDateSchema,
  departmentId: idSchema.optional(),
  userId: idSchema.optional(),
  // 查詢字串只有一個值時會是純字串而非陣列，兩種形式都接受
  types: z
    .preprocess(
      (v) => (typeof v === 'string' ? [v] : v),
      z.array(z.enum(['late', 'early_leave', 'missing_punch', 'absent'])).min(1),
    )
    .optional(),
});
export type AnomalyQuery = z.infer<typeof anomalyQuerySchema>;

export interface AnomalyRow {
  date: string;
  userId: string;
  userName: string;
  employeeNo: string;
  departmentName: string | null;
  type: 'late' | 'early_leave' | 'missing_punch' | 'absent';
  clockInAt: string | null;
  clockOutAt: string | null;
  deviationMinutes: number | null;
}

/** 假別額度總覽。 */
export const balanceOverviewQuerySchema = paginationQuerySchema.extend({
  departmentId: idSchema.optional(),
  leaveTypeId: idSchema.optional(),
  /** 只列出在指定天數內有額度到期的使用者 */
  expiringWithinDays: z.coerce.number().int().min(1).max(365).optional(),
});
export type BalanceOverviewQuery = z.infer<typeof balanceOverviewQuerySchema>;

export interface BalanceOverviewRow {
  userId: string;
  userName: string;
  employeeNo: string;
  departmentName: string | null;
  leaveTypeCode: string;
  grantedMinutes: number;
  usedMinutes: number;
  availableMinutes: number;
  expiringMinutes: number;
  nextExpiryAt: string | null;
}

/** 匯出。語系決定欄位標題的語言。 */
export const exportQuerySchema = z.object({
  locale: localeSchema.optional(),
});
export type ExportQuery = z.infer<typeof exportQuerySchema>;
