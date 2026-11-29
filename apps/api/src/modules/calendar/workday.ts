import {
  breakSpanMinutes,
  hasBreakWindow,
  HolidayType,
  minutesToTime,
  type WorkingDayInfo,
} from '@ams/shared';
import { atMinuteOfDay, weekdayOf } from '../../lib/datetime';

/**
 * 工作日與應出勤時數的權威判定。
 *
 * 這是純函式模組，不碰資料庫：打卡判定、請假時數換算、加班檢核與報表
 * 全部共用這裡的規則，避免同一套邏輯在各處被重寫而產生分歧。
 */

/** 判定所需的班表資訊。 */
export interface ScheduleSpec {
  /** 上班時刻，距午夜的分鐘數 */
  startMinute: number;
  /** 下班時刻，距午夜的分鐘數。小於 startMinute 表示跨日班 */
  endMinute: number;
  /** 休息開始時刻，距午夜的分鐘數。與 breakEndMinute 相同表示沒有休息時段 */
  breakStartMinute: number;
  /** 休息結束時刻，距午夜的分鐘數 */
  breakEndMinute: number;
  lateGraceMinutes: number;
  earlyLeaveGraceMinutes: number;
  /** 一週工作日，0（週日）至 6（週六） */
  workdays: number[];
}

/** 班表的識別資訊。代碼可為空：既有班表不保證推得出代碼。 */
export interface ScheduleIdentity {
  id: string;
  code: string | null;
  name: string;
}

/**
 * 某使用者某一日「適用的班表」。
 *
 * 有調班時取被指定班表的時刻、休息與緩衝；工作日設定一律沿用基本班表，
 * 因為調班只換「當天上哪一班」，不改變當天要不要上班。
 */
export interface EffectiveSchedule extends ScheduleSpec, ScheduleIdentity {
  /** 該日班別來自調班 */
  isAdjusted: boolean;
}

/**
 * 合併基本班表與調班指定的班表。
 *
 * 調班指定的班表即為基本班表時視同未調班，讓「isAdjusted 為真」恆等於「班別確實不同」。
 */
export function effectiveScheduleOf(
  base: ScheduleSpec & ScheduleIdentity,
  assigned: (ScheduleSpec & ScheduleIdentity) | null,
): EffectiveSchedule {
  if (!assigned || assigned.id === base.id) {
    return {
      ...pickSchedule(base),
      id: base.id,
      code: base.code,
      name: base.name,
      isAdjusted: false,
    };
  }
  return {
    ...pickSchedule(assigned),
    workdays: base.workdays,
    id: assigned.id,
    code: assigned.code,
    name: assigned.name,
    isAdjusted: true,
  };
}

/** 只取 ScheduleSpec 的欄位，避免把資料列的其他欄位（例如 isDefault）帶進判定。 */
export function pickSchedule(s: ScheduleSpec): ScheduleSpec {
  return {
    startMinute: s.startMinute,
    endMinute: s.endMinute,
    breakStartMinute: s.breakStartMinute,
    breakEndMinute: s.breakEndMinute,
    lateGraceMinutes: s.lateGraceMinutes,
    earlyLeaveGraceMinutes: s.earlyLeaveGraceMinutes,
    workdays: s.workdays,
  };
}

/** 工作日判定的核心結果，不含班表識別。識別資訊由呼叫端依該日適用的班表補上。 */
export type WorkingDayCore = Omit<
  WorkingDayInfo,
  'scheduleId' | 'scheduleCode' | 'scheduleName' | 'isAdjusted'
>;

/** 行事曆對某一日的覆寫。 */
export interface HolidaySpec {
  type: string;
  name: string;
}

/**
 * 班表的單日跨度分鐘數。
 *
 * 下班時刻小於上班時刻代表跨日班，例如 22:00-06:00 的跨度為 8 小時。
 */
export function scheduleSpanMinutes(schedule: ScheduleSpec): number {
  return schedule.endMinute > schedule.startMinute
    ? schedule.endMinute - schedule.startMinute
    : 1440 - schedule.startMinute + schedule.endMinute;
}

/** 休息時段的長度。開始與結束相同表示沒有休息時段。 */
export function breakMinutesOf(schedule: ScheduleSpec): number {
  return breakSpanMinutes(schedule.breakStartMinute, schedule.breakEndMinute);
}

/** 單日應出勤分鐘數＝上下班跨度扣除休息時間。 */
export function dailyWorkMinutes(schedule: ScheduleSpec): number {
  return Math.max(0, scheduleSpanMinutes(schedule) - breakMinutesOf(schedule));
}

/** 班表是否跨日。 */
export function isOvernightSchedule(schedule: ScheduleSpec): boolean {
  return schedule.endMinute <= schedule.startMinute;
}

/**
 * 判定某一業務日期對某位使用者而言是否為工作日。
 *
 * 優先順序：行事曆覆寫班表。
 *   - 標記為假日：即使落在班表工作日也視為非工作日
 *   - 標記為補班日：即使落在班表非工作日也視為工作日
 *   - 無行事曆設定：依班表的一週工作日判定
 *
 * 跨日班以「上班日」為準：22:00 上班、隔日 06:00 下班的班次，
 * 整段工時都歸屬於上班那一天。
 */
export function resolveWorkingDay(
  date: string,
  schedule: ScheduleSpec,
  holiday?: HolidaySpec | null,
): WorkingDayCore {
  const expectedWorkMinutes = dailyWorkMinutes(schedule);
  // 班次與休息的時刻不受工作日判定影響，前端據此顯示班表與推導請假單位
  const times = {
    shiftStartTime: minutesToTime(schedule.startMinute),
    shiftEndTime: minutesToTime(schedule.endMinute),
    breakStartTime: hasBreakWindow(schedule.breakStartMinute, schedule.breakEndMinute)
      ? minutesToTime(schedule.breakStartMinute)
      : null,
    breakEndTime: hasBreakWindow(schedule.breakStartMinute, schedule.breakEndMinute)
      ? minutesToTime(schedule.breakEndMinute)
      : null,
  };

  if (holiday?.type === HolidayType.HOLIDAY) {
    return {
      date,
      isWorkingDay: false,
      expectedWorkMinutes: 0,
      ...times,
      reason: 'holiday',
      holidayName: holiday.name,
    };
  }

  if (holiday?.type === HolidayType.MAKEUP_WORKDAY) {
    return {
      date,
      isWorkingDay: true,
      expectedWorkMinutes,
      ...times,
      reason: null,
      holidayName: holiday.name,
    };
  }

  const isScheduledWorkday = schedule.workdays.includes(weekdayOf(date));
  return {
    date,
    isWorkingDay: isScheduledWorkday,
    expectedWorkMinutes: isScheduledWorkday ? expectedWorkMinutes : 0,
    ...times,
    reason: isScheduledWorkday ? null : 'schedule',
    holidayName: holiday?.name ?? null,
  };
}

/**
 * 判定遲到分鐘數。
 *
 * 上班打卡晚於「班表上班時刻 + 遲到緩衝」才算遲到；
 * 回傳值為超出班表上班時刻的分鐘數（不扣除緩衝），供報表統計實際遲到時間。
 */
export function lateMinutes(schedule: ScheduleSpec, clockInMinuteOfDay: number): number {
  const threshold = schedule.startMinute + schedule.lateGraceMinutes;
  if (clockInMinuteOfDay <= threshold) return 0;
  return clockInMinuteOfDay - schedule.startMinute;
}

/**
 * 判定早退分鐘數。
 *
 * 下班打卡早於「班表下班時刻 - 早退緩衝」才算早退。
 * 跨日班的下班時刻落在隔日，因此比較前先將其還原到同一條時間軸上。
 */
export function earlyLeaveMinutes(schedule: ScheduleSpec, clockOutMinuteOfDay: number): number {
  const scheduledEnd = isOvernightSchedule(schedule)
    ? schedule.endMinute + 1440
    : schedule.endMinute;
  // 跨日班的下班打卡若落在隔日凌晨，同樣要加一天才能與班表比較
  const actualEnd =
    isOvernightSchedule(schedule) && clockOutMinuteOfDay < schedule.startMinute
      ? clockOutMinuteOfDay + 1440
      : clockOutMinuteOfDay;

  const threshold = scheduledEnd - schedule.earlyLeaveGraceMinutes;
  if (actualEnd >= threshold) return 0;
  return scheduledEnd - actualEnd;
}

/**
 * 計算實際工作分鐘數。
 *
 * 以上下班的絕對時間差扣除班表的休息時間；不足休息時間時以 0 計。
 */
export function workedMinutes(clockInAt: Date, clockOutAt: Date, schedule: ScheduleSpec): number {
  const spanMinutes = Math.round((clockOutAt.getTime() - clockInAt.getTime()) / 60_000);
  return Math.max(0, spanMinutes - breakMinutesOf(schedule));
}

/**
 * 某一業務日期上的休息時段實際時間點。沒有休息時段時回傳 null。
 *
 * 跨日班的休息若落在隔日（休息開始早於上班時刻），時間點會往後推一天，
 * 與 scheduledWindow 對下班時刻的處理一致。
 */
export function breakWindowOn(
  workDate: string,
  schedule: ScheduleSpec,
): { start: Date; end: Date } | null {
  if (!hasBreakWindow(schedule.breakStartMinute, schedule.breakEndMinute)) return null;
  const overnight = isOvernightSchedule(schedule);
  const startMinute =
    overnight && schedule.breakStartMinute < schedule.startMinute
      ? schedule.breakStartMinute + 1440
      : schedule.breakStartMinute;
  return {
    start: atMinuteOfDay(workDate, startMinute),
    end: atMinuteOfDay(workDate, startMinute + breakMinutesOf(schedule)),
  };
}
