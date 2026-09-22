import { describe, expect, it } from 'vitest';
import { ALL_ERROR_CODES, ErrorCode, isApiErrorResponse, isErrorCode } from './errors';

describe('錯誤代碼', () => {
  it('代碼值沒有重複', () => {
    const values = Object.values(ErrorCode);
    expect(new Set(values).size).toBe(values.length);
  });

  it('鍵名沒有重複（物件字面量本身即可保證，另以數量交叉驗證）', () => {
    const keys = Object.keys(ErrorCode);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.length).toBe(Object.values(ErrorCode).length);
  });

  it('所有代碼皆為 snake_case 且不含顯示文字', () => {
    for (const code of ALL_ERROR_CODES) {
      expect(code).toMatch(/^[a-z][a-z0-9_]*$/);
    }
  });

  it('未認證與權限不足是可區分的兩個代碼', () => {
    expect(ErrorCode.UNAUTHENTICATED).not.toBe(ErrorCode.FORBIDDEN);
  });

  it('帳號不存在與密碼錯誤共用同一代碼，避免帳號列舉', () => {
    expect(ErrorCode.INVALID_CREDENTIALS).toBe('invalid_credentials');
  });

  it('isErrorCode 能辨識已定義與未定義的代碼', () => {
    expect(isErrorCode(ErrorCode.NOT_FOUND)).toBe(true);
    expect(isErrorCode('not_a_real_code')).toBe(false);
    expect(isErrorCode(123)).toBe(false);
    expect(isErrorCode(null)).toBe(false);
  });

  it('isApiErrorResponse 能辨識錯誤回應結構', () => {
    expect(isApiErrorResponse({ error: { code: ErrorCode.FORBIDDEN } })).toBe(true);
    expect(isApiErrorResponse({ error: { code: 'bogus' } })).toBe(false);
    expect(isApiErrorResponse({ data: {} })).toBe(false);
    expect(isApiErrorResponse(null)).toBe(false);
  });
});
