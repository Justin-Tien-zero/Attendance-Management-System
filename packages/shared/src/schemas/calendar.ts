import { z } from 'zod';
import { AttendanceStatus, HolidayType, Weekday } from '../enums';
import {
  breakSpanMinutes,
  dateRangeQuerySchema,
  idSchema,
  isBreakWithinShift,
  isoDateSchema,
  isoDateTimeSchema,
  paginationQuerySchema,
  reasonSchema,
  timeOfDaySchema,
  timeToMinutes,
  trimmedString,
} from './common';

/**
 * 班表。下班時間早於上班時間表示跨日班。
 *
 * 休息以明確的起訖時刻表示而非僅有長度：時數換算需要知道休息落在哪一段，
 * 上下半天也以休息時段為分界。開始與結束相同表示沒有休息時段。
 */
const workScheduleBase = z.object({
  name: trimmedString(100),
  /**
   * 班別代碼。跨語系的識別依據，報表與統計以此分組而非以名稱。
   * 既有班表不保證推得出代碼，因此可留空；留空者在依班別分組時歸入未指派。
   */
  code: z
    .string()
    .trim()
    .max(10)
    .nullable()
    .optional()
    .transform((v) => (v === '' ? null : v)),
  startTime: timeOfDaySchema,
  endTime: timeOfDaySchema,
  breakStartTime: timeOfDaySchema,
  breakEndTime: timeOfDaySchema,
  lateGraceMinutes: z.coerce.number().int().min(0).max(240),
  earlyLeaveGraceMinutes: z.coerce.number().int().min(0).max(240),
  /** 工作日以 0（週日）至 6（週六）表示 */
  workdays: z
    .array(z.nativeEnum(Weekday))
    .min(1, '至少需指定一個工作日')
    .refine((v) => new Set(v).size === v.length, '工作日不可重複'),
  isDefault: z.boolean().default(false),
});

/** 休息時段必須完整落在班次區間內。跨日班的休息時刻以上班日為基準。 */
function breakWithinShift(v: {
  startTime: string;
  endTime: string;
  breakStartTime: string;
  breakEndTime: string;
}): boolean {
  return isBreakWithinShift(
    timeToMinutes(v.startTime),
    timeToMinutes(v.endTime),
    timeToMinutes(v.breakStartTime),
    timeToMinutes(v.breakEndTime),
  );
}

/** 休息長度不得超過班次跨度，藉此擋下起訖顛倒而被視為跨日的設定。 */
function breakSpanValid(v: {
  startTime: string;
  endTime: string;
  breakStartTime: string;
  breakEndTime: string;
}): boolean {
  const start = timeToMinutes(v.startTime);
  const end = timeToMinutes(v.endTime);
  const shiftSpan = end > start ? end - start : 1440 - start + end;
  return (
    breakSpanMinutes(timeToMinutes(v.breakStartTime), timeToMinutes(v.breakEndTime)) <= shiftSpan
  );
}

export const workScheduleSchema = workScheduleBase
  .refine(breakSpanValid, { message: '休息結束時間不得早於開始時間', path: ['breakEndTime'] })
  .refine(breakWithinShift, {
    message: '休息時段必須落在上下班時間之內',
    path: ['breakStartTime'],
  });
export type WorkScheduleInput = z.infer<typeof workScheduleSchema>;

/** 修改班表：所有欄位選填，區間檢查由伺服端在合併現值後執行。 */
export const updateWorkScheduleSchema = workScheduleBase.partial();
export type UpdateWorkScheduleInput = z.infer<typeof updateWorkScheduleSchema>;

export interface WorkScheduleDetail extends WorkScheduleInput {
  id: string;
  /** 休息時段的長度，由起訖時刻推導 */
  breakMinutes: number;
  /** 單日應出勤分鐘數＝上下班時間差扣除休息時段長度 */
  dailyWorkMinutes: number;
  assignedUserCount: number;
}

/** 公司行事曆。覆寫班表的工作日設定。 */
export const holidaySchema = z.object({
  date: isoDateSchema,
  name: trimmedString(100),
  type: z.nativeEnum(HolidayType),
});
export type HolidayInput = z.infer<typeof holidaySchema>;

/** 年度批次匯入。重複日期會被略過而非中斷整批匯入。 */
export const importHolidaysSchema = z.object({
  items: z.array(holidaySchema).min(1, '至少需一筆資料').max(500),
});
export type ImportHolidaysInput = z.infer<typeof importHolidaysSchema>;

export interface ImportHolidaysResult {
  created: number;
  skipped: number;
  /** 因日期已存在而略過的項目 */
  skippedDates: string[];
}

/** 打卡。時間一律以伺服器為準，請求不接受任何時間欄位。 */
export const clockActionSchema = z.object({}).strict();

export interface TodayClockState {
  workDate: string;
  clockInAt: string | null;
  clockOutAt: string | null;
  status: AttendanceStatus | null;
  workMinutes: number | null;
  /** 目前可執行的動作，已完成上下班打卡時為 null */
  nextAction: 'clock_in' | 'clock_out' | null;
  isWorkingDay: boolean;
}

export interface AttendanceRecordDetail {
  id: string;
  userId: string;
  userName: string;
  workDate: string;
  clockInAt: string | null;
  clockOutAt: string | null;
  clockInIp: string | null;
  clockOutIp: string | null;
  workMinutes: number | null;
  status: AttendanceStatus;
  isManuallyAdjusted: boolean;
  note: string | null;
}

export const listAttendanceQuerySchema = paginationQuerySchema.extend({
  from: isoDateSchema,
  to: isoDateSchema,
  userId: idSchema.optional(),
  departmentId: idSchema.optional(),
  status: z.nativeEnum(AttendanceStatus).optional(),
});
export type ListAttendanceQuery = z.infer<typeof listAttendanceQuerySchema>;

export const myAttendanceQuerySchema = dateRangeQuerySchema;

/** 管理者補登或修正。原因必填。 */
export const adjustAttendanceSchema = z
  .object({
    userId: idSchema,
    workDate: isoDateSchema,
    clockInAt: isoDateTimeSchema.nullable().optional(),
    clockOutAt: isoDateTimeSchema.nullable().optional(),
    note: z.string().trim().max(200).optional(),
    reason: reasonSchema,
  })
  .refine((v) => v.clockInAt !== undefined || v.clockOutAt !== undefined, {
    message: '至少需提供上班或下班時間其中之一',
    path: ['clockInAt'],
  });
export type AdjustAttendanceInput = z.infer<typeof adjustAttendanceSchema>;

/** 工作日判定結果，供請假時數換算與報表共用。 */
export interface WorkingDayInfo {
  date: string;
  isWorkingDay: boolean;
  expectedWorkMinutes: number;
  /** 該日的班次起訖時刻（HH:mm）。非工作日仍會帶出，供前端顯示班表 */
  shiftStartTime: string;
  shiftEndTime: string;
  /** 該日的休息時段起訖時刻（HH:mm）。沒有休息時段時為 null */
  breakStartTime: string | null;
  breakEndTime: string | null;
  /** 非工作日的原因：班表非工作日或行事曆假日 */
  reason: 'schedule' | 'holiday' | null;
  holidayName: string | null;
  /** 該日適用的班表。有調班時為調班所指定者，否則為基本班表 */
  scheduleId: string;
  scheduleCode: string | null;
  scheduleName: string;
  /** 該日班別來自調班 */
  isAdjusted: boolean;
}
