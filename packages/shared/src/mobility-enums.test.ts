import { describe, expect, it } from 'vitest';
import {
  isMobilityCountry,
  MOBILITY_COUNTRIES,
  MOBILITY_COUNTRY_TIMEZONES,
  MOBILITY_OPEN_TASK_STATUSES,
  MOBILITY_SATISFIED_TASK_STATUSES,
  MobilityAnchorEvent,
  MobilityCaseStatus,
  MobilityDeadlineKind,
  MobilityOffsetUnit,
  MobilityRelation,
  MobilityStepOwner,
  MobilityStepScope,
  MobilityTaskAction,
  MobilityTaskStatus,
} from './enums';

const enums = {
  MobilityAnchorEvent,
  MobilityOffsetUnit,
  MobilityRelation,
  MobilityStepScope,
  MobilityDeadlineKind,
  MobilityStepOwner,
  MobilityTaskStatus,
  MobilityTaskAction,
  MobilityCaseStatus,
};

describe('外派列舉', () => {
  it.each(Object.entries(enums))('%s 的代碼值沒有重複且為 snake_case', (_name, obj) => {
    const values = Object.values(obj);
    expect(new Set(values).size).toBe(values.length);
    for (const value of values) expect(value).toMatch(/^[a-z][a-z_]*$/);
  });

  it('派駐地時區表的每個值都是執行環境認得的 IANA 時區', () => {
    for (const timeZone of Object.values(MOBILITY_COUNTRY_TIMEZONES)) {
      expect(() => new Intl.DateTimeFormat('en', { timeZone })).not.toThrow();
    }
  });

  it('國家代碼為 ISO 3166-1 二位大寫字母', () => {
    for (const country of MOBILITY_COUNTRIES) expect(country).toMatch(/^[A-Z]{2}$/);
  });

  it('isMobilityCountry 只認時區表中的國家，不認原型鏈上的屬性', () => {
    expect(isMobilityCountry('JP')).toBe(true);
    expect(isMobilityCountry('jp')).toBe(false);
    expect(isMobilityCountry('SG')).toBe(false);
    expect(isMobilityCountry('toString')).toBe(false);
    expect(isMobilityCountry(undefined)).toBe(false);
  });

  it('未結束與已滿足的狀態互斥，且都不含已被取代', () => {
    for (const status of MOBILITY_OPEN_TASK_STATUSES) {
      expect(MOBILITY_SATISFIED_TASK_STATUSES).not.toContain(status);
    }
    expect(MOBILITY_OPEN_TASK_STATUSES).not.toContain(MobilityTaskStatus.SUPERSEDED);
    expect(MOBILITY_SATISFIED_TASK_STATUSES).not.toContain(MobilityTaskStatus.SUPERSEDED);
  });
});
