import { AttendanceStatus, type WorkingDayInfo } from '@ams/shared';
import { describe, expect, it } from 'vitest';
import type { ScheduleSpec } from '../calendar/workday';
import { determineStatus, effectiveWindow, scheduledWindow } from './status';

const standard: ScheduleSpec = {
  startMinute: 9 * 60,
  endMinute: 18 * 60,
  breakStartMinute: 12 * 60,
  breakEndMinute: 13 * 60,
  lateGraceMinutes: 10,
  earlyLeaveGraceMinutes: 0,
  workdays: [1, 2, 3, 4, 5],
};

const DATE = '2026-03-02'; // 週一
const workingDay: WorkingDayInfo = {
  date: DATE,
  isWorkingDay: true,
  expectedWorkMinutes: 480,
  shiftStartTime: '09:00',
  shiftEndTime: '18:00',
  breakStartTime: '12:00',
  breakEndTime: '13:00',
  reason: null,
  holidayName: null,
};
const holiday: WorkingDayInfo = {
  ...workingDay,
  isWorkingDay: false,
  expectedWorkMinutes: 0,
  reason: 'holiday',
  holidayName: '假日',
};

/** 以 Asia/Taipei 的時刻建立時間點。 */
const taipei = (hhmm: string, date = DATE) => new Date(`${date}T${hhmm}:00+08:00`);
const AFTER_WORK = taipei('20:00');

function judge(overrides: Partial<Parameters<typeof determineStatus>[0]>) {
  return determineStatus({
    workDate: DATE,
    schedule: standard,
    workingDay,
    clockInAt: null,
    clockOutAt: null,
    approvedLeaves: [],
    now: AFTER_WORK,
    ...overrides,
  });
}

describe('班表時間窗', () => {
  it('依業務日期與班表產生上下班時間點', () => {
    const w = scheduledWindow(DATE, standard);
    expect(w.start.toISOString()).toBe(taipei('09:00').toISOString());
    expect(w.end.toISOString()).toBe(taipei('18:00').toISOString());
  });

  it('跨日班的下班時間落在隔日', () => {
    const w = scheduledWindow(DATE, { ...standard, startMinute: 22 * 60, endMinute: 6 * 60 });
    expect(w.start.toISOString()).toBe(taipei('22:00').toISOString());
    expect(w.end.toISOString()).toBe(taipei('06:00', '2026-03-03').toISOString());
  });
});

describe('遲到判定', () => {
  it('緩衝內上班為正常', () => {
    const r = judge({ clockInAt: taipei('09:08'), clockOutAt: taipei('18:00') });
    expect(r.status).toBe(AttendanceStatus.NORMAL);
    expect(r.lateMinutes).toBe(0);
  });

  it('剛好在緩衝邊界為正常', () => {
    expect(judge({ clockInAt: taipei('09:10'), clockOutAt: taipei('18:00') }).status).toBe(
      AttendanceStatus.NORMAL,
    );
  });

  it('超過緩衝為遲到，時數自班表上班時刻起算', () => {
    const r = judge({ clockInAt: taipei('09:15'), clockOutAt: taipei('18:00') });
    expect(r.status).toBe(AttendanceStatus.LATE);
    expect(r.lateMinutes).toBe(15);
  });
});

describe('早退判定', () => {
  it('提早下班為早退', () => {
    const r = judge({ clockInAt: taipei('09:00'), clockOutAt: taipei('17:30') });
    expect(r.status).toBe(AttendanceStatus.EARLY_LEAVE);
    expect(r.earlyLeaveMinutes).toBe(30);
  });

  it('既遲到又早退', () => {
    const r = judge({ clockInAt: taipei('09:30'), clockOutAt: taipei('17:00') });
    expect(r.status).toBe(AttendanceStatus.LATE_AND_EARLY_LEAVE);
    expect(r.lateMinutes).toBe(30);
    expect(r.earlyLeaveMinutes).toBe(60);
  });
});

describe('缺卡判定', () => {
  it('工作日結束後只有上班打卡為缺卡', () => {
    expect(judge({ clockInAt: taipei('09:00'), clockOutAt: null }).status).toBe(
      AttendanceStatus.MISSING_PUNCH,
    );
  });

  it('工作日尚未結束時只有上班打卡為正常（仍在上班中）', () => {
    const r = judge({ clockInAt: taipei('09:00'), clockOutAt: null, now: taipei('14:00') });
    expect(r.status).toBe(AttendanceStatus.NORMAL);
  });

  it('只有下班打卡（由補登產生）在工作日結束後為缺卡', () => {
    expect(judge({ clockInAt: null, clockOutAt: taipei('18:00') }).status).toBe(
      AttendanceStatus.MISSING_PUNCH,
    );
  });
});

describe('非工作日', () => {
  it('假日打卡不判遲到早退', () => {
    const r = judge({
      workingDay: holiday,
      clockInAt: taipei('11:00'),
      clockOutAt: taipei('15:00'),
    });
    expect(r.status).toBe(AttendanceStatus.NON_WORKING_DAY);
    expect(r.lateMinutes).toBe(0);
    expect(r.earlyLeaveMinutes).toBe(0);
  });
});

describe('已核准假單對判定的影響', () => {
  it('上午請假、下午於假單結束後及時上班不判遲到', () => {
    const r = judge({
      clockInAt: taipei('13:05'),
      clockOutAt: taipei('18:00'),
      approvedLeaves: [{ startAt: taipei('09:00'), endAt: taipei('13:00') }],
    });
    expect(r.status).toBe(AttendanceStatus.NORMAL);
  });

  it('上午請假但超過假單結束時間加緩衝才上班仍算遲到', () => {
    const r = judge({
      clockInAt: taipei('13:30'),
      clockOutAt: taipei('18:00'),
      approvedLeaves: [{ startAt: taipei('09:00'), endAt: taipei('13:00') }],
    });
    expect(r.status).toBe(AttendanceStatus.LATE);
    expect(r.lateMinutes).toBe(30);
  });

  it('下午請假、於假單開始前下班不判早退', () => {
    const r = judge({
      clockInAt: taipei('09:00'),
      clockOutAt: taipei('13:00'),
      approvedLeaves: [{ startAt: taipei('13:00'), endAt: taipei('18:00') }],
    });
    expect(r.status).toBe(AttendanceStatus.NORMAL);
  });

  it('整日請假時視為正常，不判缺卡', () => {
    const r = judge({
      clockInAt: null,
      clockOutAt: null,
      approvedLeaves: [{ startAt: taipei('09:00'), endAt: taipei('18:00') }],
    });
    expect(r.status).toBe(AttendanceStatus.NORMAL);
    expect(r.fullyOnLeave).toBe(true);
  });

  it('跨多日的假單涵蓋整日同樣視為整日請假', () => {
    const r = judge({
      approvedLeaves: [
        { startAt: taipei('09:00', '2026-03-01'), endAt: taipei('18:00', '2026-03-05') },
      ],
    });
    expect(r.fullyOnLeave).toBe(true);
  });

  it('中段請假不改變上下班時間', () => {
    const w = effectiveWindow(scheduledWindow(DATE, standard), [
      { startAt: taipei('12:00'), endAt: taipei('14:00') },
    ]);
    expect(w.start.toISOString()).toBe(taipei('09:00').toISOString());
    expect(w.end.toISOString()).toBe(taipei('18:00').toISOString());
    expect(w.fullyOnLeave).toBe(false);
  });

  it('上下午各一張假單合起來涵蓋整日', () => {
    const w = effectiveWindow(scheduledWindow(DATE, standard), [
      { startAt: taipei('09:00'), endAt: taipei('13:00') },
      { startAt: taipei('13:00'), endAt: taipei('18:00') },
    ]);
    expect(w.fullyOnLeave).toBe(true);
  });
});
