import { describe, expect, it } from 'vitest';
import { computeDueAt, formatHostDue, hostDateOf, hostTimezoneOf } from './host-time';

const TOKYO = 'Asia/Tokyo';
const KOLKATA = 'Asia/Kolkata';

describe('computeDueAt', () => {
  it('抵達後 14 日內：日本時間抵達日 + 14 日當天結束', () => {
    const due = computeDueAt(
      { occurredOn: '2027-01-10', occurredMinute: 15 * 60 },
      { value: 14, unit: 'day' },
      TOKYO,
    );
    // 日本時間 2027-01-24 23:59:59.999 = UTC 14:59:59.999
    expect(due.toISOString()).toBe('2027-01-24T14:59:59.999Z');
    expect(formatHostDue(due, 'day', TOKYO)).toBe('2027-01-24');
  });

  it('以日計的期限不受事件時刻影響', () => {
    const withTime = computeDueAt(
      { occurredOn: '2027-01-10', occurredMinute: 23 * 60 },
      { value: 14, unit: 'day' },
      TOKYO,
    );
    const withoutTime = computeDueAt(
      { occurredOn: '2027-01-10', occurredMinute: null },
      { value: 14, unit: 'day' },
      TOKYO,
    );
    expect(withTime).toEqual(withoutTime);
  });

  it('抵達後 24 小時內：印度時間 22:30 抵達，隔天 22:30 到期', () => {
    const due = computeDueAt(
      { occurredOn: '2027-02-01', occurredMinute: 22 * 60 + 30 },
      { value: 24, unit: 'hour' },
      KOLKATA,
    );
    // 印度 UTC+5:30：2027-02-02 22:30 = UTC 17:00
    expect(due.toISOString()).toBe('2027-02-02T17:00:00.000Z');
    expect(formatHostDue(due, 'hour', KOLKATA)).toBe('2027-02-02 22:30');
  });

  it('事件未記錄時刻：小時偏移從當地零時起算', () => {
    const due = computeDueAt(
      { occurredOn: '2027-03-05', occurredMinute: null },
      { value: 24, unit: 'hour' },
      KOLKATA,
    );
    expect(formatHostDue(due, 'hour', KOLKATA)).toBe('2027-03-06 00:00');
  });

  it('抵達前 60 天：負偏移落在抵達日之前', () => {
    const due = computeDueAt(
      { occurredOn: '2027-04-01', occurredMinute: null },
      { value: -60, unit: 'day' },
      TOKYO,
    );
    expect(formatHostDue(due, 'day', TOKYO)).toBe('2027-01-31');
    expect(due.toISOString()).toBe('2027-01-31T14:59:59.999Z');
  });

  it('期限遇到派駐地假日不順延：元旦到期就是元旦', () => {
    const due = computeDueAt(
      { occurredOn: '2026-12-18', occurredMinute: null },
      { value: 14, unit: 'day' },
      TOKYO,
    );
    expect(formatHostDue(due, 'day', TOKYO)).toBe('2027-01-01');
  });

  it('同一個日期在不同派駐地是不同的時間點', () => {
    const anchor = { occurredOn: '2027-01-10', occurredMinute: null };
    const jp = computeDueAt(anchor, { value: 0, unit: 'day' }, TOKYO);
    const ind = computeDueAt(anchor, { value: 0, unit: 'day' }, KOLKATA);
    expect(ind.getTime() - jp.getTime()).toBe(3.5 * 3600 * 1000);
  });
});

describe('hostDateOf', () => {
  it('同一時間點在台灣已是隔天、在印度仍是前一天', () => {
    const instant = new Date('2027-02-02T17:00:00Z'); // 台灣 2027-02-03 01:00
    expect(hostDateOf(instant, KOLKATA)).toBe('2027-02-02');
    expect(hostDateOf(instant, 'Asia/Taipei')).toBe('2027-02-03');
  });
});

describe('hostTimezoneOf', () => {
  it('依派駐國取得時區，未知的國家拋出錯誤', () => {
    expect(hostTimezoneOf('JP')).toBe(TOKYO);
    expect(() => hostTimezoneOf('SG')).toThrow();
  });
});
