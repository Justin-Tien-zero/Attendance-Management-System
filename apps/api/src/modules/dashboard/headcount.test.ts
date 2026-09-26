import { describe, expect, it } from 'vitest';
import {
  attritionRate,
  avgTenureMonths,
  endOfMonth,
  endOfYear,
  headcountOn,
  isEmployedOn,
  leftDuring,
  trendCheckpoints,
} from './headcount';

const span = (hireDate: string, terminationDate: string | null = null) => ({
  hireDate,
  terminationDate,
});

describe('在職判定', () => {
  it('到職日當天起算在職', () => {
    expect(isEmployedOn(span('2026-03-01'), '2026-02-28')).toBe(false);
    expect(isEmployedOn(span('2026-03-01'), '2026-03-01')).toBe(true);
  });

  it('離職日當天仍在職，隔日起離開', () => {
    const s = span('2025-01-01', '2026-03-31');
    expect(isEmployedOn(s, '2026-03-31')).toBe(true);
    expect(isEmployedOn(s, '2026-04-01')).toBe(false);
  });

  it('到職日落在期間中間時，之前的日子不算在職', () => {
    const s = span('2026-03-15');
    expect(isEmployedOn(s, '2026-03-14')).toBe(false);
    expect(isEmployedOn(s, '2026-03-15')).toBe(true);
  });

  it('計算某日的在職人數', () => {
    const spans = [span('2025-01-01'), span('2025-01-01', '2026-02-28'), span('2026-03-10')];
    expect(headcountOn(spans, '2026-03-01')).toBe(1);
    expect(headcountOn(spans, '2026-03-10')).toBe(2);
  });
});

describe('期間離職人數', () => {
  const spans = [
    span('2024-01-01', '2026-01-15'),
    span('2024-01-01', '2026-03-31'),
    span('2024-01-01', '2026-05-01'),
    span('2024-01-01'),
    // 狀態為離職但沒有離職日：無從判定落在哪一期間，一律不計入
    span('2024-01-01', null),
  ];

  it('只計入離職日落在期間內者', () => {
    expect(leftDuring(spans, '2026-01-01', '2026-04-30')).toBe(2);
  });

  it('離職日落在期間外者不計入', () => {
    expect(leftDuring(spans, '2026-02-01', '2026-02-28')).toBe(0);
  });

  it('沒有離職日者不計入', () => {
    expect(leftDuring(spans, '2000-01-01', '2099-12-31')).toBe(3);
  });
});

describe('離職率', () => {
  it('以期初與期末的平均為分母', () => {
    // 5 ÷ ((100 + 90) ÷ 2) × 100 = 5.26%
    expect(attritionRate(5, 100, 90)).toBe(5.26);
  });

  it('期初與期末皆為 0 時不適用', () => {
    expect(attritionRate(0, 0, 0)).toBeNull();
  });

  it('全數離職時為 200%，不特別截斷', () => {
    // 分母是期初與期末的平均，期末為 0 時分母僅剩一半
    expect(attritionRate(10, 10, 0)).toBe(200);
  });
});

describe('平均年資', () => {
  it('只計入期末仍在職者', () => {
    const spans = [span('2025-09-26'), span('2020-01-01', '2026-01-01')];
    // 只剩一位，2025-09-26 至 2026-09-26 為 365 天 ≈ 11.99 個月
    expect(avgTenureMonths(spans, '2026-09-26')).toBeCloseTo(11.99, 1);
  });

  it('無在職者時不適用', () => {
    expect(avgTenureMonths([span('2020-01-01', '2026-01-01')], '2026-09-26')).toBeNull();
  });
});

describe('趨勢取樣點', () => {
  it('依月取每月最後一日', () => {
    const points = trendCheckpoints('2026-01-01', '2026-03-31', 'month');
    expect(points.map((p) => p.label)).toEqual(['2026-01', '2026-02', '2026-03']);
    expect(points.map((p) => p.asOf)).toEqual(['2026-01-31', '2026-02-28', '2026-03-31']);
  });

  it('期間結束於月中時最後一點取結束日', () => {
    const points = trendCheckpoints('2026-01-01', '2026-03-15', 'month');
    expect(points).toHaveLength(3);
    expect(points[2]?.asOf).toBe('2026-03-15');
  });

  it('依年取每年最後一日', () => {
    const points = trendCheckpoints('2024-06-01', '2026-06-30', 'year');
    expect(points.map((p) => p.label)).toEqual(['2024', '2025', '2026']);
    expect(points.map((p) => p.asOf)).toEqual(['2024-12-31', '2025-12-31', '2026-06-30']);
  });

  it('起訖同一個月時只有一點', () => {
    const points = trendCheckpoints('2026-02-05', '2026-02-20', 'month');
    expect(points).toHaveLength(1);
    expect(points[0]?.asOf).toBe('2026-02-20');
  });
});

describe('區間邊界', () => {
  it('閏年的二月為 29 日', () => {
    expect(endOfMonth('2024-02-10')).toBe('2024-02-29');
    expect(endOfMonth('2026-02-10')).toBe('2026-02-28');
  });

  it('年底', () => {
    expect(endOfYear('2026-05-05')).toBe('2026-12-31');
  });
});
