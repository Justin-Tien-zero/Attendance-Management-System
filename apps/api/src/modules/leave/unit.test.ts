import { LeaveUnit } from '@ams/shared';
import { describe, expect, it } from 'vitest';
import type { ScheduleSpec } from '../calendar/workday';
import { resolveLeaveWindow, unitMinutesOnDay } from './unit';

/** 標準班：09:00-18:00、休息 12:00-13:00。 */
const standard: ScheduleSpec = {
  startMinute: 9 * 60,
  endMinute: 18 * 60,
  breakStartMinute: 12 * 60,
  breakEndMinute: 13 * 60,
  lateGraceMinutes: 10,
  earlyLeaveGraceMinutes: 0,
  workdays: [1, 2, 3, 4, 5],
};

/** G 班：08:00-16:40、休息 12:00-12:40，上下半天各 4 小時。 */
const g: ScheduleSpec = {
  ...standard,
  startMinute: 8 * 60,
  endMinute: 16 * 60 + 40,
  breakStartMinute: 12 * 60,
  breakEndMinute: 12 * 60 + 40,
};

/** 休息偏離中央：09:00-18:00、休息 11:30-12:10。 */
const offCenter: ScheduleSpec = {
  ...standard,
  breakStartMinute: 11 * 60 + 30,
  breakEndMinute: 12 * 60 + 10,
};

/** 無休息時段的班表。 */
const noBreak: ScheduleSpec = { ...standard, breakStartMinute: 0, breakEndMinute: 0 };

/** 大夜班：22:00-06:00，休息隔日 02:00-03:00。 */
const overnight: ScheduleSpec = {
  ...standard,
  startMinute: 22 * 60,
  endMinute: 6 * 60,
  breakStartMinute: 2 * 60,
  breakEndMinute: 3 * 60,
};

const taipei = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00+08:00`).toISOString();
const MON = '2026-03-02';
const FRI = '2026-03-06';

describe('整天', () => {
  it('單一日期取班次的上下班時刻', () => {
    const w = resolveLeaveWindow({ unit: LeaveUnit.FULL_DAY, startDate: MON }, () => g);
    expect(w.startAt.toISOString()).toBe(taipei(MON, '08:00'));
    expect(w.endAt.toISOString()).toBe(taipei(MON, '16:40'));
    expect(unitMinutesOnDay(LeaveUnit.FULL_DAY, MON, g)).toBe(480);
  });

  it('跨多日取首日上班至末日下班', () => {
    const w = resolveLeaveWindow(
      { unit: LeaveUnit.FULL_DAY, startDate: MON, endDate: FRI },
      () => standard,
    );
    expect(w.startAt.toISOString()).toBe(taipei(MON, '09:00'));
    expect(w.endAt.toISOString()).toBe(taipei(FRI, '18:00'));
  });

  it('跨日班的整天結束於隔日', () => {
    const w = resolveLeaveWindow({ unit: LeaveUnit.FULL_DAY, startDate: MON }, () => overnight);
    expect(w.startAt.toISOString()).toBe(taipei(MON, '22:00'));
    expect(w.endAt.toISOString()).toBe(taipei('2026-03-03', '06:00'));
    expect(unitMinutesOnDay(LeaveUnit.FULL_DAY, MON, overnight)).toBe(420);
  });
});

describe('半天', () => {
  it('上半天為上班時刻至休息開始', () => {
    const w = resolveLeaveWindow({ unit: LeaveUnit.HALF_DAY_AM, startDate: MON }, () => g);
    expect(w.startAt.toISOString()).toBe(taipei(MON, '08:00'));
    expect(w.endAt.toISOString()).toBe(taipei(MON, '12:00'));
    expect(unitMinutesOnDay(LeaveUnit.HALF_DAY_AM, MON, g)).toBe(240);
  });

  it('下半天為休息結束至下班時刻', () => {
    const w = resolveLeaveWindow({ unit: LeaveUnit.HALF_DAY_PM, startDate: MON }, () => g);
    expect(w.startAt.toISOString()).toBe(taipei(MON, '12:40'));
    expect(w.endAt.toISOString()).toBe(taipei(MON, '16:40'));
    expect(unitMinutesOnDay(LeaveUnit.HALF_DAY_PM, MON, g)).toBe(240);
  });

  it('休息不在正中央時上下半天時數不相等', () => {
    expect(unitMinutesOnDay(LeaveUnit.HALF_DAY_AM, MON, offCenter)).toBe(150);
    expect(unitMinutesOnDay(LeaveUnit.HALF_DAY_PM, MON, offCenter)).toBe(350);
    const am = resolveLeaveWindow({ unit: LeaveUnit.HALF_DAY_AM, startDate: MON }, () => offCenter);
    expect(am.endAt.toISOString()).toBe(taipei(MON, '11:30'));
    const pm = resolveLeaveWindow({ unit: LeaveUnit.HALF_DAY_PM, startDate: MON }, () => offCenter);
    expect(pm.startAt.toISOString()).toBe(taipei(MON, '12:10'));
  });

  it('沒有休息時段時以班次中點切分且兩半相等', () => {
    const am = resolveLeaveWindow({ unit: LeaveUnit.HALF_DAY_AM, startDate: MON }, () => noBreak);
    const pm = resolveLeaveWindow({ unit: LeaveUnit.HALF_DAY_PM, startDate: MON }, () => noBreak);
    expect(am.endAt.toISOString()).toBe(taipei(MON, '13:30'));
    expect(pm.startAt.toISOString()).toBe(taipei(MON, '13:30'));
    expect(unitMinutesOnDay(LeaveUnit.HALF_DAY_AM, MON, noBreak)).toBe(270);
    expect(unitMinutesOnDay(LeaveUnit.HALF_DAY_PM, MON, noBreak)).toBe(270);
  });

  it('跨日班的下半天自隔日的休息結束起算', () => {
    const pm = resolveLeaveWindow({ unit: LeaveUnit.HALF_DAY_PM, startDate: MON }, () => overnight);
    expect(pm.startAt.toISOString()).toBe(taipei('2026-03-03', '03:00'));
    expect(pm.endAt.toISOString()).toBe(taipei('2026-03-03', '06:00'));
  });
});

describe('小時假', () => {
  it('直接採用使用者輸入的時刻', () => {
    const w = resolveLeaveWindow(
      { unit: LeaveUnit.HOURLY, startDate: MON, startTime: '10:20', endTime: '14:50' },
      () => standard,
    );
    expect(w.startAt.toISOString()).toBe(taipei(MON, '10:20'));
    expect(w.endAt.toISOString()).toBe(taipei(MON, '14:50'));
  });

  it('不限整點或半點', () => {
    const w = resolveLeaveWindow(
      { unit: LeaveUnit.HOURLY, startDate: MON, startTime: '09:05', endTime: '09:35' },
      () => standard,
    );
    expect(w.startAt.toISOString()).toBe(taipei(MON, '09:05'));
    expect(w.endAt.toISOString()).toBe(taipei(MON, '09:35'));
  });
});

describe('逐日班表（調班）', () => {
  it('整天假的起日與迄日班別不同時，各取當日班表', () => {
    const night: ScheduleSpec = {
      ...standard,
      startMinute: 22 * 60,
      endMinute: 6 * 60,
      breakStartMinute: 0,
      breakEndMinute: 0,
    };
    const w = resolveLeaveWindow(
      { unit: LeaveUnit.FULL_DAY, startDate: MON, endDate: FRI },
      (date) => (date === MON ? night : standard),
    );
    expect(w.startAt.toISOString()).toBe(taipei(MON, '22:00'));
    expect(w.endAt.toISOString()).toBe(taipei(FRI, '18:00'));
  });

  it('半天假取當日的班表', () => {
    const w = resolveLeaveWindow({ unit: LeaveUnit.HALF_DAY_AM, startDate: MON }, (date) =>
      date === MON ? standard : { ...standard, startMinute: 6 * 60 },
    );
    expect(w.startAt.toISOString()).toBe(taipei(MON, '09:00'));
  });
});
