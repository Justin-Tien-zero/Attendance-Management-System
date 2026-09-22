import { describe, expect, it } from 'vitest';
import {
  addMonths,
  annualLeaveDays,
  defaultAnnualExpiry,
  fullMonthsBetween,
  statutoryGrantDates,
  tierForServiceMonths,
  type TierSpec,
} from './annual-leave';

/** 勞基法第 38 條的級距（與 seed 相同）。 */
const TIERS: TierSpec[] = [
  {
    minServiceMonths: 6,
    maxServiceMonths: 12,
    grantedDays: 3,
    incrementDaysPerYear: null,
    maxDays: null,
  },
  {
    minServiceMonths: 12,
    maxServiceMonths: 24,
    grantedDays: 7,
    incrementDaysPerYear: null,
    maxDays: null,
  },
  {
    minServiceMonths: 24,
    maxServiceMonths: 36,
    grantedDays: 10,
    incrementDaysPerYear: null,
    maxDays: null,
  },
  {
    minServiceMonths: 36,
    maxServiceMonths: 60,
    grantedDays: 14,
    incrementDaysPerYear: null,
    maxDays: null,
  },
  {
    minServiceMonths: 60,
    maxServiceMonths: 120,
    grantedDays: 15,
    incrementDaysPerYear: null,
    maxDays: null,
  },
  {
    minServiceMonths: 120,
    maxServiceMonths: null,
    grantedDays: 16,
    incrementDaysPerYear: 1,
    maxDays: 30,
  },
];

describe('年資月數', () => {
  it('同日為滿月', () => {
    expect(fullMonthsBetween('2026-01-15', '2026-02-15')).toBe(1);
    expect(fullMonthsBetween('2026-01-15', '2026-02-14')).toBe(0);
  });

  it('跨年計算', () => {
    expect(fullMonthsBetween('2025-03-01', '2026-03-01')).toBe(12);
    expect(fullMonthsBetween('2020-03-01', '2026-02-28')).toBe(71);
  });

  it('月底到職以目標月最後一天為滿月', () => {
    expect(fullMonthsBetween('2026-01-31', '2026-02-28')).toBe(1);
    expect(fullMonthsBetween('2026-01-31', '2026-02-27')).toBe(0);
  });

  it('未到職不會出現負數', () => {
    expect(fullMonthsBetween('2026-06-01', '2026-01-01')).toBe(0);
  });
});

describe('級距選擇', () => {
  it('未滿六個月沒有級距', () => {
    expect(tierForServiceMonths(5, TIERS)).toBeNull();
  });

  it('剛滿六個月落入第一級', () => {
    expect(tierForServiceMonths(6, TIERS)?.grantedDays).toBe(3);
  });

  it('滿一年前一個月仍在第一級', () => {
    expect(tierForServiceMonths(11, TIERS)?.grantedDays).toBe(3);
  });

  it('滿一年落入第二級', () => {
    expect(tierForServiceMonths(12, TIERS)?.grantedDays).toBe(7);
  });
});

describe('特休天數', () => {
  it.each([
    [0, 0],
    [5, 0],
    [6, 3],
    [11, 3],
    [12, 7],
    [23, 7],
    [24, 10],
    [35, 10],
    [36, 14],
    [59, 14],
    [60, 15],
    [119, 15],
    [120, 16],
    [131, 16],
    [132, 17],
    [144, 18],
    [288, 30],
    [300, 30],
    [400, 30],
  ])('年資 %i 個月核給 %i 日', (months, days) => {
    expect(annualLeaveDays(months, TIERS)).toBe(days);
  });

  it('十年以上每滿一年加一日，最多三十日', () => {
    // 10 年 16 日，第 24 年達 30 日，之後封頂
    expect(annualLeaveDays(120 + 13 * 12, TIERS)).toBe(29);
    expect(annualLeaveDays(120 + 14 * 12, TIERS)).toBe(30);
    expect(annualLeaveDays(120 + 20 * 12, TIERS)).toBe(30);
  });
});

describe('月份加法', () => {
  it('一般情形', () => {
    expect(addMonths('2026-01-15', 6)).toBe('2026-07-15');
    expect(addMonths('2026-01-15', 12)).toBe('2027-01-15');
  });

  it('月底到職在短月取最後一天', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2024-01-31', 1)).toBe('2024-02-29');
  });
});

describe('級距週年日', () => {
  it('到職未滿六個月沒有任何核給', () => {
    expect(statutoryGrantDates('2026-01-01', '2026-06-30', TIERS)).toEqual([]);
  });

  it('到職滿六個月時只有第一級', () => {
    const grants = statutoryGrantDates('2026-01-01', '2026-07-01', TIERS);
    expect(grants).toEqual([{ periodStart: '2026-07-01', serviceMonths: 6, days: 3 }]);
  });

  it('到職滿三年時列出四次核給', () => {
    const grants = statutoryGrantDates('2023-01-01', '2026-01-01', TIERS);
    expect(grants.map((g) => [g.periodStart, g.days])).toEqual([
      ['2023-07-01', 3],
      ['2024-01-01', 7],
      ['2025-01-01', 10],
      ['2026-01-01', 14],
    ]);
  });

  it('十年以上每年一次核給並遞增', () => {
    const grants = statutoryGrantDates('2014-01-01', '2026-01-01', TIERS);
    const lastThree = grants.slice(-3).map((g) => [g.periodStart, g.days]);
    expect(lastThree).toEqual([
      ['2024-01-01', 16],
      ['2025-01-01', 17],
      ['2026-01-01', 18],
    ]);
  });
});

describe('預設到期日', () => {
  it('期間起日起算一年的前一天', () => {
    expect(defaultAnnualExpiry('2026-03-01')).toBe('2027-02-28');
    expect(defaultAnnualExpiry('2024-02-29')).toBe('2025-02-27');
  });
});
