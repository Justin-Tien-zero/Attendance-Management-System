import { HolidayType } from '@ams/shared';
import { describe, expect, it } from 'vitest';
import {
  dailyWorkMinutes,
  earlyLeaveMinutes,
  isOvernightSchedule,
  lateMinutes,
  resolveWorkingDay,
  scheduleSpanMinutes,
  workedMinutes,
  type ScheduleSpec,
} from './workday';

/** 標準班：09:00-18:00、休息 60 分、遲到緩衝 10 分、週一至週五。 */
const standard: ScheduleSpec = {
  startMinute: 9 * 60,
  endMinute: 18 * 60,
  breakStartMinute: 12 * 60,
  breakEndMinute: 13 * 60,
  lateGraceMinutes: 10,
  earlyLeaveGraceMinutes: 0,
  workdays: [1, 2, 3, 4, 5],
};

/** 大夜班：22:00-06:00（跨日）、休息 60 分。 */
const overnight: ScheduleSpec = {
  ...standard,
  startMinute: 22 * 60,
  endMinute: 6 * 60,
};

// 2026-03-02 為週一，03-07 為週六，03-08 為週日
const MONDAY = '2026-03-02';
const SATURDAY = '2026-03-07';
const SUNDAY = '2026-03-08';

describe('班表時數計算', () => {
  it('一般班次的跨度為上下班時刻差', () => {
    expect(scheduleSpanMinutes(standard)).toBe(540);
  });

  it('單日應出勤時數為跨度扣除休息時間', () => {
    expect(dailyWorkMinutes(standard)).toBe(480);
  });

  it('跨日班的跨度跨越午夜正確計算', () => {
    expect(scheduleSpanMinutes(overnight)).toBe(480);
    expect(dailyWorkMinutes(overnight)).toBe(420);
  });

  it('可辨識跨日班', () => {
    expect(isOvernightSchedule(standard)).toBe(false);
    expect(isOvernightSchedule(overnight)).toBe(true);
  });

  it('休息時間長於跨度時應出勤時數為零而非負值', () => {
    // 休息長於班次跨度時應出勤時數以 0 計（schema 會擋下這種設定，計算仍須安全）
    expect(
      dailyWorkMinutes({ ...standard, breakStartMinute: 9 * 60, breakEndMinute: 19 * 60 }),
    ).toBe(0);
  });
});

describe('工作日判定', () => {
  it('班表工作日且無行事曆設定時為工作日', () => {
    const info = resolveWorkingDay(MONDAY, standard);
    expect(info.isWorkingDay).toBe(true);
    expect(info.expectedWorkMinutes).toBe(480);
    expect(info.reason).toBeNull();
  });

  it('班表非工作日時為非工作日，原因為班表', () => {
    const info = resolveWorkingDay(SATURDAY, standard);
    expect(info.isWorkingDay).toBe(false);
    expect(info.expectedWorkMinutes).toBe(0);
    expect(info.reason).toBe('schedule');
  });

  it('假日落在班表工作日時視為非工作日', () => {
    const info = resolveWorkingDay(MONDAY, standard, {
      type: HolidayType.HOLIDAY,
      name: '和平紀念日',
    });
    expect(info.isWorkingDay).toBe(false);
    expect(info.expectedWorkMinutes).toBe(0);
    expect(info.reason).toBe('holiday');
    expect(info.holidayName).toBe('和平紀念日');
  });

  it('補班日落在班表非工作日時視為工作日', () => {
    const info = resolveWorkingDay(SATURDAY, standard, {
      type: HolidayType.MAKEUP_WORKDAY,
      name: '補行上班',
    });
    expect(info.isWorkingDay).toBe(true);
    expect(info.expectedWorkMinutes).toBe(480);
    expect(info.reason).toBeNull();
    expect(info.holidayName).toBe('補行上班');
  });

  it('週日在標準班表下為非工作日', () => {
    expect(resolveWorkingDay(SUNDAY, standard).isWorkingDay).toBe(false);
  });

  it('自訂工作日的班表依其設定判定', () => {
    const weekendShift: ScheduleSpec = { ...standard, workdays: [0, 6] };
    expect(resolveWorkingDay(SATURDAY, weekendShift).isWorkingDay).toBe(true);
    expect(resolveWorkingDay(MONDAY, weekendShift).isWorkingDay).toBe(false);
  });

  it('跨日班以上班日為準判定工作日', () => {
    // 週一上班、週二凌晨下班：整段工時歸屬週一
    expect(resolveWorkingDay(MONDAY, overnight).isWorkingDay).toBe(true);
    expect(resolveWorkingDay(MONDAY, overnight).expectedWorkMinutes).toBe(420);
  });
});

describe('遲到判定', () => {
  it('準時上班不算遲到', () => {
    expect(lateMinutes(standard, 9 * 60)).toBe(0);
  });

  it('緩衝時間內不算遲到', () => {
    expect(lateMinutes(standard, 9 * 60 + 8)).toBe(0);
  });

  it('剛好在緩衝邊界不算遲到', () => {
    expect(lateMinutes(standard, 9 * 60 + 10)).toBe(0);
  });

  it('超過緩衝一分鐘即算遲到，時數自班表上班時刻起算', () => {
    expect(lateMinutes(standard, 9 * 60 + 11)).toBe(11);
  });

  it('大幅遲到時回傳實際超出的分鐘數', () => {
    expect(lateMinutes(standard, 9 * 60 + 45)).toBe(45);
  });

  it('提早到班不算遲到', () => {
    expect(lateMinutes(standard, 8 * 60 + 30)).toBe(0);
  });

  it('無緩衝設定時晚一分鐘即算遲到', () => {
    expect(lateMinutes({ ...standard, lateGraceMinutes: 0 }, 9 * 60 + 1)).toBe(1);
  });
});

describe('早退判定', () => {
  it('準時下班不算早退', () => {
    expect(earlyLeaveMinutes(standard, 18 * 60)).toBe(0);
  });

  it('提早下班算早退，回傳提早的分鐘數', () => {
    expect(earlyLeaveMinutes(standard, 17 * 60 + 30)).toBe(30);
  });

  it('延後下班不算早退', () => {
    expect(earlyLeaveMinutes(standard, 19 * 60)).toBe(0);
  });

  it('緩衝時間內不算早退', () => {
    const withGrace = { ...standard, earlyLeaveGraceMinutes: 15 };
    expect(earlyLeaveMinutes(withGrace, 17 * 60 + 50)).toBe(0);
    expect(earlyLeaveMinutes(withGrace, 17 * 60 + 40)).toBe(20);
  });

  it('跨日班於隔日準時下班不算早退', () => {
    // 06:00 下班，落在隔日凌晨
    expect(earlyLeaveMinutes(overnight, 6 * 60)).toBe(0);
  });

  it('跨日班於隔日提早下班算早退', () => {
    expect(earlyLeaveMinutes(overnight, 5 * 60)).toBe(60);
  });
});

describe('實際工作時數', () => {
  it('以上下班時間差扣除休息時間', () => {
    const inAt = new Date('2026-03-02T01:00:00Z');
    const outAt = new Date('2026-03-02T10:00:00Z');
    expect(workedMinutes(inAt, outAt, standard)).toBe(480);
  });

  it('工時不足休息時間時以零計，不出現負值', () => {
    const inAt = new Date('2026-03-02T01:00:00Z');
    const outAt = new Date('2026-03-02T01:30:00Z');
    expect(workedMinutes(inAt, outAt, standard)).toBe(0);
  });

  it('跨日的上下班時間差正確計算', () => {
    const inAt = new Date('2026-03-02T14:00:00Z');
    const outAt = new Date('2026-03-02T22:00:00Z');
    expect(workedMinutes(inAt, outAt, overnight)).toBe(420);
  });
});
