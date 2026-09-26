import { describe, expect, it } from 'vitest';
import { isAbsentDay } from './absence';

describe('缺勤判定', () => {
  const base = {
    date: '2026-09-10',
    today: '2026-09-26',
    isWorkingDay: true,
    hasRecord: false,
    fullyOnLeave: false,
  };

  it('已過去的工作日無打卡且未請假：計為缺勤', () => {
    expect(isAbsentDay(base)).toBe(true);
  });

  it('未來的工作日無打卡：不計為缺勤', () => {
    expect(isAbsentDay({ ...base, date: '2026-10-05' })).toBe(false);
  });

  it('今日無打卡：不計為缺勤，當日尚未結束', () => {
    expect(isAbsentDay({ ...base, date: base.today })).toBe(false);
  });

  it('整日請假：不計為缺勤', () => {
    expect(isAbsentDay({ ...base, fullyOnLeave: true })).toBe(false);
  });

  it('有打卡紀錄：不計為缺勤', () => {
    expect(isAbsentDay({ ...base, hasRecord: true })).toBe(false);
  });

  it('非工作日：不計為缺勤', () => {
    expect(isAbsentDay({ ...base, isWorkingDay: false })).toBe(false);
  });

  it('非工作日即使同時無打卡且已過去，仍不計為缺勤', () => {
    expect(isAbsentDay({ ...base, isWorkingDay: false, date: '2026-01-01' })).toBe(false);
  });
});
