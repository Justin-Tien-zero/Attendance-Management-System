import { describe, expect, it } from 'vitest';
import type { ScheduleSpec, WorkingDayCore } from '../calendar/workday';
import { breakWindow, computeLeaveDuration, leaveMinutesOnDay } from './duration';

const standard: ScheduleSpec = {
  startMinute: 9 * 60,
  endMinute: 18 * 60,
  breakStartMinute: 12 * 60,
  breakEndMinute: 13 * 60,
  lateGraceMinutes: 10,
  earlyLeaveGraceMinutes: 0,
  workdays: [1, 2, 3, 4, 5],
};
const taipei = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00+08:00`);

/** 2026-03-02（週一）起一週，週六日非工作日。 */
function week(overrides: Record<string, boolean> = {}): Map<string, WorkingDayCore> {
  const map = new Map<string, WorkingDayCore>();
  const dates = [
    '2026-02-27',
    '2026-02-28',
    '2026-03-01',
    '2026-03-02',
    '2026-03-03',
    '2026-03-04',
    '2026-03-05',
    '2026-03-06',
    '2026-03-07',
    '2026-03-08',
    '2026-03-09',
  ];
  for (const d of dates) {
    const dow = new Date(d + 'T00:00:00Z').getUTCDay();
    const working = overrides[d] ?? (dow >= 1 && dow <= 5);
    map.set(d, {
      date: d,
      isWorkingDay: working,
      expectedWorkMinutes: working ? 480 : 0,
      shiftStartTime: '09:00',
      shiftEndTime: '18:00',
      breakStartTime: '12:00',
      breakEndTime: '13:00',
      reason: working ? null : 'schedule',
      holidayName: null,
    });
  }
  return map;
}

describe('休息時段', () => {
  it('取自班表設定的起訖時刻', () => {
    const b = breakWindow('2026-03-02', standard)!;
    expect(b.start.toISOString()).toBe(taipei('2026-03-02', '12:00').toISOString());
    expect(b.end.toISOString()).toBe(taipei('2026-03-02', '13:00').toISOString());
  });

  it('休息不在班次正中央時如實反映', () => {
    // 08:00-16:40、休息 12:00-12:40：中點為 12:20，與實際休息位置不同
    const g: ScheduleSpec = {
      ...standard,
      startMinute: 8 * 60,
      endMinute: 16 * 60 + 40,
      breakStartMinute: 12 * 60,
      breakEndMinute: 12 * 60 + 40,
    };
    const b = breakWindow('2026-03-02', g)!;
    expect(b.start.toISOString()).toBe(taipei('2026-03-02', '12:00').toISOString());
    expect(b.end.toISOString()).toBe(taipei('2026-03-02', '12:40').toISOString());
    // 上半天 08:00-12:00 為 240 分，下半天 12:40-16:40 亦為 240 分
    expect(
      leaveMinutesOnDay(
        '2026-03-02',
        taipei('2026-03-02', '08:00'),
        taipei('2026-03-02', '12:00'),
        g,
      ),
    ).toBe(240);
    expect(
      leaveMinutesOnDay(
        '2026-03-02',
        taipei('2026-03-02', '12:40'),
        taipei('2026-03-02', '16:40'),
        g,
      ),
    ).toBe(240);
  });

  it('休息偏離中央時上下半天時數不相等', () => {
    // 09:00-18:00、休息 11:30-12:10：上半天 150 分、下半天 350 分
    const g: ScheduleSpec = {
      ...standard,
      breakStartMinute: 11 * 60 + 30,
      breakEndMinute: 12 * 60 + 10,
    };
    expect(
      leaveMinutesOnDay(
        '2026-03-02',
        taipei('2026-03-02', '09:00'),
        taipei('2026-03-02', '11:30'),
        g,
      ),
    ).toBe(150);
    expect(
      leaveMinutesOnDay(
        '2026-03-02',
        taipei('2026-03-02', '12:10'),
        taipei('2026-03-02', '18:00'),
        g,
      ),
    ).toBe(350);
  });

  it('無休息時為 null', () => {
    expect(
      breakWindow('2026-03-02', { ...standard, breakStartMinute: 0, breakEndMinute: 0 }),
    ).toBeNull();
  });
});

describe('單日時數', () => {
  it('整日請假為 480 分（扣除休息）', () => {
    expect(
      leaveMinutesOnDay(
        '2026-03-02',
        taipei('2026-03-02', '09:00'),
        taipei('2026-03-02', '18:00'),
        standard,
      ),
    ).toBe(480);
  });

  it('上午請假（09:00-12:00）為 180 分', () => {
    expect(
      leaveMinutesOnDay(
        '2026-03-02',
        taipei('2026-03-02', '09:00'),
        taipei('2026-03-02', '12:00'),
        standard,
      ),
    ).toBe(180);
  });

  it('請到休息結束（09:00-13:00）不計入休息的 60 分', () => {
    expect(
      leaveMinutesOnDay(
        '2026-03-02',
        taipei('2026-03-02', '09:00'),
        taipei('2026-03-02', '13:00'),
        standard,
      ),
    ).toBe(180);
  });

  it('跨越休息時段的請假扣除休息', () => {
    expect(
      leaveMinutesOnDay(
        '2026-03-02',
        taipei('2026-03-02', '12:00'),
        taipei('2026-03-02', '15:00'),
        standard,
      ),
    ).toBe(120);
  });

  it('班表外的時間不計入', () => {
    expect(
      leaveMinutesOnDay(
        '2026-03-02',
        taipei('2026-03-02', '07:00'),
        taipei('2026-03-02', '10:00'),
        standard,
      ),
    ).toBe(60);
    expect(
      leaveMinutesOnDay(
        '2026-03-02',
        taipei('2026-03-02', '19:00'),
        taipei('2026-03-02', '21:00'),
        standard,
      ),
    ).toBe(0);
  });
});

describe('整段請假', () => {
  it('週五至下週一只計入週五與週一', () => {
    const r = computeLeaveDuration(
      taipei('2026-03-06', '09:00'),
      taipei('2026-03-09', '18:00'),
      () => standard,
      week(),
    );
    expect(r.totalMinutes).toBe(960);
    expect(r.breakdown.map((b) => b.date)).toEqual(['2026-03-06', '2026-03-09']);
  });

  it('五個工作日為 2400 分', () => {
    const r = computeLeaveDuration(
      taipei('2026-03-02', '09:00'),
      taipei('2026-03-06', '18:00'),
      () => standard,
      week(),
    );
    expect(r.totalMinutes).toBe(2400);
    expect(r.breakdown).toHaveLength(5);
  });

  it('區間全為非工作日時為 0', () => {
    const r = computeLeaveDuration(
      taipei('2026-03-07', '09:00'),
      taipei('2026-03-08', '18:00'),
      () => standard,
      week(),
    );
    expect(r.totalMinutes).toBe(0);
    expect(r.breakdown).toEqual([]);
  });

  it('假日落在區間中不計入', () => {
    const r = computeLeaveDuration(
      taipei('2026-03-02', '09:00'),
      taipei('2026-03-04', '18:00'),
      () => standard,
      week({ '2026-03-03': false }),
    );
    expect(r.totalMinutes).toBe(960);
  });

  it('補班日的週六計入', () => {
    const r = computeLeaveDuration(
      taipei('2026-03-07', '09:00'),
      taipei('2026-03-07', '18:00'),
      () => standard,
      week({ '2026-03-07': true }),
    );
    expect(r.totalMinutes).toBe(480);
  });

  it('跨日班的請假歸屬上班日', () => {
    // 22:00-06:00 的休息設在隔日 02:00-03:00，落在班次區間內
    const night: ScheduleSpec = {
      ...standard,
      startMinute: 22 * 60,
      endMinute: 6 * 60,
      breakStartMinute: 2 * 60,
      breakEndMinute: 3 * 60,
    };
    // 週一 22:00 上班至週二 06:00 的班次整段請假
    const r = computeLeaveDuration(
      taipei('2026-03-02', '22:00'),
      taipei('2026-03-03', '06:00'),
      () => night,
      week(),
    );
    expect(r.breakdown).toEqual([{ date: '2026-03-02', minutes: 420 }]);
  });
});

describe('逐日班表（調班）', () => {
  // C 班 22:00 至隔日 06:00、無休息
  const cShift: ScheduleSpec = {
    ...standard,
    startMinute: 22 * 60,
    endMinute: 6 * 60,
    breakStartMinute: 0,
    breakEndMinute: 0,
  };

  it('多日整天假中間一天為 C 班時，該日以 C 班的時段計入', () => {
    const scheduleOn = (date: string) => (date === '2026-03-03' ? cShift : standard);
    const r = computeLeaveDuration(
      taipei('2026-03-02', '09:00'),
      taipei('2026-03-04', '18:00'),
      scheduleOn,
      week(),
    );
    expect(r.breakdown).toEqual([
      { date: '2026-03-02', minutes: 480 },
      { date: '2026-03-03', minutes: 480 },
      { date: '2026-03-04', minutes: 480 },
    ]);
  });

  it('跨日班往前一天時取前一天自己的班表', () => {
    // 週一為 C 班、週二為一般班；請週二 00:00–06:00，應歸入週一的 C 班
    const scheduleOn = (date: string) => (date === '2026-03-02' ? cShift : standard);
    const r = computeLeaveDuration(
      taipei('2026-03-03', '00:00'),
      taipei('2026-03-03', '06:00'),
      scheduleOn,
      week(),
    );
    expect(r.breakdown).toEqual([{ date: '2026-03-02', minutes: 360 }]);
  });
});
