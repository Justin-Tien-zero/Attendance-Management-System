import { AttendanceStatus, type WorkingDayInfo } from '@ams/shared';
import { atMinuteOfDay } from '../../lib/datetime';
import { isOvernightSchedule, type ScheduleSpec } from '../calendar/workday';

/**
 * 出勤狀態判定的純函式。
 *
 * 輸入班表、工作日資訊、已核准假單的時段與打卡時間，輸出狀態與遲到／早退分鐘數。
 * 不碰資料庫，讓規則能以單元測試逐一驗證邊界。
 */

/** 已核准假單在該工作日涵蓋的時段。 */
export interface LeaveInterval {
  startAt: Date;
  endAt: Date;
}

export interface StatusInput {
  workDate: string;
  schedule: ScheduleSpec;
  workingDay: WorkingDayInfo;
  clockInAt: Date | null;
  clockOutAt: Date | null;
  /** 與該工作日重疊的已核准假單 */
  approvedLeaves: LeaveInterval[];
  /** 判定時的現在時間，用來決定「工作日是否已結束」 */
  now: Date;
}

export interface StatusResult {
  status: AttendanceStatus;
  lateMinutes: number;
  earlyLeaveMinutes: number;
  /** 整日皆被假單涵蓋 */
  fullyOnLeave: boolean;
}

/** 班表在某一業務日期上的實際上下班時間點。跨日班的下班時間落在隔日。 */
export function scheduledWindow(
  workDate: string,
  schedule: ScheduleSpec,
): { start: Date; end: Date } {
  const start = atMinuteOfDay(workDate, schedule.startMinute);
  const endMinute = isOvernightSchedule(schedule) ? schedule.endMinute + 1440 : schedule.endMinute;
  const end = atMinuteOfDay(workDate, endMinute);
  return { start, end };
}

/**
 * 以已核准假單縮減應出勤的時間窗。
 *
 * 上午請假：應上班時間往後推到假單結束；下午請假：應下班時間往前拉到假單開始。
 * 中段請假不改變上下班時間，仍須依班表打卡。
 */
export function effectiveWindow(
  window: { start: Date; end: Date },
  leaves: LeaveInterval[],
): { start: Date; end: Date; fullyOnLeave: boolean } {
  let { start, end } = window;

  for (const leave of leaves) {
    const coversStart = leave.startAt <= start;
    const coversEnd = leave.endAt >= end;

    if (coversStart && coversEnd) {
      return { start, end, fullyOnLeave: true };
    }
    if (coversStart && leave.endAt > start) start = leave.endAt;
    if (coversEnd && leave.startAt < end) end = leave.startAt;
  }

  return { start, end, fullyOnLeave: start >= end };
}

export function determineStatus(input: StatusInput): StatusResult {
  const { workDate, schedule, workingDay, clockInAt, clockOutAt, approvedLeaves, now } = input;

  // 非工作日的打卡一律不判遲到、早退或缺勤
  if (!workingDay.isWorkingDay) {
    return {
      status: AttendanceStatus.NON_WORKING_DAY,
      lateMinutes: 0,
      earlyLeaveMinutes: 0,
      fullyOnLeave: false,
    };
  }

  const window = scheduledWindow(workDate, schedule);
  const effective = effectiveWindow(window, approvedLeaves);

  // 整日請假：不論有無打卡都視為正常，不判遲到早退
  if (effective.fullyOnLeave) {
    return {
      status: AttendanceStatus.NORMAL,
      lateMinutes: 0,
      earlyLeaveMinutes: 0,
      fullyOnLeave: true,
    };
  }

  const workdayEnded = now >= window.end;

  // 缺卡：只有單邊打卡，且該工作日已結束。工作日未結束前的「尚未下班」是正常狀態
  if ((clockInAt === null) !== (clockOutAt === null) && workdayEnded) {
    return {
      status: AttendanceStatus.MISSING_PUNCH,
      lateMinutes: 0,
      earlyLeaveMinutes: 0,
      fullyOnLeave: false,
    };
  }

  const graceMs = (m: number) => m * 60_000;

  let late = 0;
  if (
    clockInAt &&
    clockInAt.getTime() > effective.start.getTime() + graceMs(schedule.lateGraceMinutes)
  ) {
    late = Math.round((clockInAt.getTime() - effective.start.getTime()) / 60_000);
  }

  let early = 0;
  if (
    clockOutAt &&
    clockOutAt.getTime() < effective.end.getTime() - graceMs(schedule.earlyLeaveGraceMinutes)
  ) {
    early = Math.round((effective.end.getTime() - clockOutAt.getTime()) / 60_000);
  }

  let status: AttendanceStatus = AttendanceStatus.NORMAL;
  if (late > 0 && early > 0) status = AttendanceStatus.LATE_AND_EARLY_LEAVE;
  else if (late > 0) status = AttendanceStatus.LATE;
  else if (early > 0) status = AttendanceStatus.EARLY_LEAVE;

  return { status, lateMinutes: late, earlyLeaveMinutes: early, fullyOnLeave: false };
}
