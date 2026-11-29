import { datesBetween, toBusinessDate } from '../../lib/datetime';
import { scheduledWindow } from '../attendance/status';
import { breakWindowOn, type ScheduleSpec } from '../calendar/workday';

/**
 * 請假時數換算的純函式。
 *
 * 逐日把請假區間與該日的班表時間窗取交集，非工作日與休息時段不計入。
 * 休息時段取自班表上明確設定的起訖時刻，不做任何位置上的推測。
 */

export interface DurationBreakdown {
  date: string;
  minutes: number;
}

function overlapMinutes(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date): number {
  const start = Math.max(aStart.getTime(), bStart.getTime());
  const end = Math.min(aEnd.getTime(), bEnd.getTime());
  return end > start ? Math.round((end - start) / 60_000) : 0;
}

/** 某工作日的休息時段。位置由班表設定決定，沒有休息時段時為 null。 */
export function breakWindow(
  workDate: string,
  schedule: ScheduleSpec,
): { start: Date; end: Date } | null {
  return breakWindowOn(workDate, schedule);
}

/** 單一工作日計入的請假分鐘數。 */
export function leaveMinutesOnDay(
  workDate: string,
  startAt: Date,
  endAt: Date,
  schedule: ScheduleSpec,
): number {
  const window = scheduledWindow(workDate, schedule);
  let minutes = overlapMinutes(startAt, endAt, window.start, window.end);
  const brk = breakWindow(workDate, schedule);
  if (brk) minutes -= overlapMinutes(startAt, endAt, brk.start, brk.end);
  return Math.max(0, minutes);
}

/**
 * 計算整段請假的實際分鐘數與逐日明細。
 *
 * workingDays 由行事曆服務提供，只有 isWorkingDay 為 true 的日期才計入。
 * scheduleOn 回傳該日適用的班表：調班日的班次與其他日子不同，
 * 每一天都必須以自己的班表取交集，不能以單一班表代表整段期間。
 */
export function computeLeaveDuration(
  startAt: Date,
  endAt: Date,
  scheduleOn: (date: string) => ScheduleSpec,
  workingDays: Map<string, { isWorkingDay: boolean }>,
): { totalMinutes: number; breakdown: DurationBreakdown[] } {
  // 跨日班的下班落在隔日，因此往前多看一天以免漏掉前一日班次的尾段
  const firstDate = toBusinessDate(new Date(startAt.getTime() - 24 * 60 * 60_000));
  const lastDate = toBusinessDate(endAt);

  const breakdown: DurationBreakdown[] = [];
  let total = 0;

  for (const date of datesBetween(firstDate, lastDate)) {
    if (!workingDays.get(date)?.isWorkingDay) continue;
    const minutes = leaveMinutesOnDay(date, startAt, endAt, scheduleOn(date));
    if (minutes <= 0) continue;
    breakdown.push({ date, minutes });
    total += minutes;
  }

  return { totalMinutes: total, breakdown };
}
