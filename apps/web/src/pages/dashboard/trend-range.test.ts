import dayjs from 'dayjs';
import { describe, expect, it } from 'vitest';
import { TREND_MONTHS, TREND_YEARS, trendRange } from './HrDashboardPage';
import { DashboardInterval } from '@ams/shared';

/**
 * 趨勢區間以今日為基準，不隨頁面期間改變。
 * 測試傳入固定的 today，否則跨月跑會變成不穩定的測試。
 */
describe('趨勢的固定區間', () => {
  const today = dayjs('2026-10-01');

  it('依月彙總時涵蓋近 12 個月，起點為該月之初', () => {
    const r = trendRange(DashboardInterval.MONTH, today);
    expect(r.to).toBe('2026-10-01');
    expect(r.from).toBe('2025-11-01');
    // 含頭含尾剛好 12 個月
    expect(dayjs(r.to).diff(dayjs(r.from), 'month') + 1).toBe(TREND_MONTHS);
  });

  it('依年彙總時涵蓋近 5 年，起點為該年之初', () => {
    const r = trendRange(DashboardInterval.YEAR, today);
    expect(r.to).toBe('2026-10-01');
    expect(r.from).toBe('2022-01-01');
    expect(dayjs(r.to).year() - dayjs(r.from).year() + 1).toBe(TREND_YEARS);
  });

  it('結束日一律為今日，與月中或月底無關', () => {
    for (const d of ['2026-10-15', '2026-02-28', '2026-12-31']) {
      const day = dayjs(d);
      expect(trendRange(DashboardInterval.MONTH, day).to).toBe(d);
      expect(trendRange(DashboardInterval.YEAR, day).to).toBe(d);
    }
  });

  it('不帶 today 時以當下為準', () => {
    expect(trendRange(DashboardInterval.MONTH).to).toBe(dayjs().format('YYYY-MM-DD'));
  });
});
