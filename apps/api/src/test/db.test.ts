import { describe, expect, it } from 'vitest';
import { assertNotDevelopmentDatabase } from './db';

describe('整合測試的資料庫防呆', () => {
  it('資料庫名稱含 test 時通過', () => {
    expect(() =>
      assertNotDevelopmentDatabase('postgresql://ams:pw@localhost:5432/ams_test?schema=public'),
    ).not.toThrow();
  });

  it('大小寫不影響判斷', () => {
    expect(() =>
      assertNotDevelopmentDatabase('postgresql://ams:pw@localhost:5432/AMS_TEST'),
    ).not.toThrow();
  });

  it('指向開發資料庫時拒絕並指出資料庫名稱', () => {
    expect(() => assertNotDevelopmentDatabase('postgresql://ams:pw@localhost:5432/ams')).toThrow(
      /ams/,
    );
  });

  it('指向正式資料庫時拒絕', () => {
    expect(() =>
      assertNotDevelopmentDatabase('postgresql://ams:pw@prod-host:5432/production'),
    ).toThrow();
  });
});
