import { ErrorCode } from '@ams/shared';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { beforeAll, describe, expect, it } from 'vitest';
import { resources } from '../i18n/locales';
import { describeError, fieldErrorMap, messageForError } from './errors';

beforeAll(async () => {
  await i18n.use(initReactI18next).init({
    resources,
    lng: 'zh-TW',
    fallbackLng: 'zh-TW',
    defaultNS: 'common',
    interpolation: { escapeValue: false },
  });
});

describe('錯誤代碼對照', () => {
  it('相同代碼在兩種語系產出對應語言的訊息並代入參數', async () => {
    const payload = {
      code: ErrorCode.INSUFFICIENT_BALANCE,
      params: { availableMinutes: 480, requestedMinutes: 960 },
    };
    const zh = messageForError(i18n.getFixedT('zh-TW'), payload);
    const en = messageForError(i18n.getFixedT('en'), payload);
    expect(zh).toBe('可用額度不足：可用 480 分，申請 960 分');
    expect(en).toBe('Insufficient balance: 480 min available, 960 min requested');
  });

  it('未知代碼退回通用訊息', () => {
    const msg = messageForError(i18n.getFixedT('en'), { code: 'bogus' as never });
    expect(msg).toBe('Something went wrong. Please try again later.');
  });

  it('從 axios 形狀的錯誤取出 API 錯誤', () => {
    const err = { response: { data: { error: { code: ErrorCode.FORBIDDEN } } } };
    expect(describeError(i18n.getFixedT('zh-TW'), err)).toBe('您沒有執行此操作的權限');
  });

  it('非 API 錯誤視為連線問題', () => {
    expect(describeError(i18n.getFixedT('en'), new Error('boom'))).toContain(
      'Cannot reach the server',
    );
  });

  it('欄位問題轉為逐欄訊息並代入參數', () => {
    const err = {
      response: {
        data: {
          error: {
            code: ErrorCode.VALIDATION_FAILED,
            fields: [
              { field: 'email', code: 'invalid_email' },
              { field: 'name', code: 'too_small_string', params: { minimum: 1 } },
            ],
          },
        },
      },
    };
    const map = fieldErrorMap(i18n.getFixedT('zh-TW'), err);
    expect(map.email).toBe('電子郵件格式不正確');
    expect(map.name).toBe('至少 1 個字元');
  });
});
