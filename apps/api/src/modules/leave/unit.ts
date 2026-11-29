import { LeaveUnit, timeToMinutes } from '@ams/shared';
import { atMinuteOfDay } from '../../lib/datetime';
import {
  breakMinutesOf,
  breakWindowOn,
  isOvernightSchedule,
  scheduleSpanMinutes,
  type ScheduleSpec,
} from '../calendar/workday';
import { scheduledWindow } from '../attendance/status';

/**
 * 請假單位 → 實際起訖時間的推導。
 *
 * 純函式，不碰資料庫。伺服端建立單據與前端試算顯示共用同一套規則，
 * 避免前端自行推導而與實際存下的時間不一致。
 */

export interface LeavePeriodRequest {
  unit: LeaveUnit;
  /** 起始日期（業務日期字串） */
  startDate: string;
  /** 結束日期。僅整天可跨多日，省略時視同與起始日期相同 */
  endDate?: string;
  /** 小時假的起訖時刻（HH:mm） */
  startTime?: string;
  endTime?: string;
}

/**
 * 半天的分界點。
 *
 * 有休息時段時以休息切分：上半天到休息開始為止，下半天自休息結束起算。
 * 沒有休息時段時退回班次中點，此時上下半天的時數必然相等。
 */
function halfDayBoundary(workDate: string, schedule: ScheduleSpec): { amEnd: Date; pmStart: Date } {
  const brk = breakWindowOn(workDate, schedule);
  if (brk) return { amEnd: brk.start, pmStart: brk.end };

  const { start } = scheduledWindow(workDate, schedule);
  const midpoint = new Date(
    start.getTime() + Math.floor(scheduleSpanMinutes(schedule) / 2) * 60_000,
  );
  return { amEnd: midpoint, pmStart: midpoint };
}

/**
 * 依請假單位推導實際的起訖時間。
 *
 * 整天可跨多日：起點取首日的上班時刻、終點取末日的下班時刻，
 * 中間的非工作日由時數換算逐日過濾，這裡不需要特別處理。
 * 首日與末日各取自己當日適用的班表——兩天可能因調班而不同班。
 */
export function resolveLeaveWindow(
  request: LeavePeriodRequest,
  scheduleOn: (date: string) => ScheduleSpec,
): { startAt: Date; endAt: Date } {
  const { unit, startDate } = request;
  const endDate = request.endDate ?? startDate;

  if (unit === LeaveUnit.HOURLY) {
    const startMinute = timeToMinutes(request.startTime!);
    const endMinute = timeToMinutes(request.endTime!);
    return {
      startAt: atMinuteOfDay(startDate, startMinute),
      endAt: atMinuteOfDay(startDate, endMinute),
    };
  }

  if (unit === LeaveUnit.FULL_DAY) {
    const first = scheduledWindow(startDate, scheduleOn(startDate));
    const last = scheduledWindow(endDate, scheduleOn(endDate));
    return { startAt: first.start, endAt: last.end };
  }

  const schedule = scheduleOn(startDate);
  const window = scheduledWindow(startDate, schedule);
  const { amEnd, pmStart } = halfDayBoundary(startDate, schedule);
  return unit === LeaveUnit.HALF_DAY_AM
    ? { startAt: window.start, endAt: amEnd }
    : { startAt: pmStart, endAt: window.end };
}

/**
 * 某一請假單位在單一工作日上的時數。
 *
 * 供前端在送出前顯示「這個單位等於多少時數」，實際存下的時數仍由
 * computeLeaveDuration 依行事曆逐日換算。
 */
export function unitMinutesOnDay(
  unit: LeaveUnit,
  workDate: string,
  schedule: ScheduleSpec,
): number {
  const span = scheduleSpanMinutes(schedule);
  if (unit === LeaveUnit.FULL_DAY) return Math.max(0, span - breakMinutesOf(schedule));

  const window = scheduledWindow(workDate, schedule);
  const { amEnd, pmStart } = halfDayBoundary(workDate, schedule);
  if (unit === LeaveUnit.HALF_DAY_AM) {
    return Math.max(0, Math.round((amEnd.getTime() - window.start.getTime()) / 60_000));
  }
  if (unit === LeaveUnit.HALF_DAY_PM) {
    return Math.max(0, Math.round((window.end.getTime() - pmStart.getTime()) / 60_000));
  }
  return 0;
}

/** 跨日班的下班落在隔日，前端顯示起訖日期時需要知道這件事。 */
export function spansNextDay(schedule: ScheduleSpec): boolean {
  return isOvernightSchedule(schedule);
}
