import { describe, expect, it } from 'vitest';
import { formatDate, formatDateTime, formatMinutes } from './datetime';

describe('formatMinutes', () => {
  it('中文以「小時／分鐘」呈現', () => {
    expect(formatMinutes(30, 'zh-TW')).toBe('30 分鐘');
    expect(formatMinutes(480, 'zh-TW')).toBe('8 小時');
    expect(formatMinutes(510, 'zh-TW')).toBe('8 小時 30 分鐘');
  });

  it('英文以 hr／min 呈現', () => {
    expect(formatMinutes(30, 'en')).toBe('30 min');
    expect(formatMinutes(480, 'en')).toBe('8 hr');
    expect(formatMinutes(510, 'en')).toBe('8 hr 30 min');
  });

  it('日文以「時間／分」呈現，不沿用中文的「小時」', () => {
    expect(formatMinutes(30, 'ja')).toBe('30分');
    expect(formatMinutes(480, 'ja')).toBe('8時間');
    expect(formatMinutes(510, 'ja')).toBe('8時間30分');
  });
});

describe('formatDateTime／formatDate', () => {
  // 2026-03-02 01:00 UTC ＝ 台北 09:00
  const instant = new Date('2026-03-02T01:00:00Z');

  it('日文與中文同為西曆的年月日寫法，以台北時區呈現', () => {
    expect(formatDateTime(instant, 'ja')).toBe('2026年03月02日 09:00');
    expect(formatDate(instant, 'ja')).toBe('2026年03月02日');
    expect(formatDateTime(instant, 'zh-TW')).toBe('2026年03月02日 09:00');
  });

  it('英文以斜線分隔', () => {
    expect(formatDateTime(instant, 'en')).toBe('2026/03/02 09:00');
  });
});
