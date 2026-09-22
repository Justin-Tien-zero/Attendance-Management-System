import { ErrorCode } from '@ams/shared';
import { describe, expect, it } from 'vitest';
import { AppError } from './app-error';
import {
  assertPasswordStrength,
  checkPasswordStrength,
  generateTemporaryPassword,
  hashPassword,
  verifyPassword,
} from './password';

describe('密碼雜湊', () => {
  it('雜湊值與明文不同，且為 bcrypt 格式', async () => {
    const hash = await hashPassword('Passw0rd');
    expect(hash).not.toBe('Passw0rd');
    expect(hash.startsWith('$2')).toBe(true);
  });

  it('相同密碼每次雜湊結果不同（加鹽）', async () => {
    const a = await hashPassword('Passw0rd');
    const b = await hashPassword('Passw0rd');
    expect(a).not.toBe(b);
  });

  it('正確密碼比對成功', async () => {
    const hash = await hashPassword('Passw0rd');
    expect(await verifyPassword('Passw0rd', hash)).toBe(true);
  });

  it('錯誤密碼比對失敗', async () => {
    const hash = await hashPassword('Passw0rd');
    expect(await verifyPassword('WrongPass1', hash)).toBe(false);
  });

  it('雜湊值格式不正確時回傳 false 而非拋出', async () => {
    expect(await verifyPassword('Passw0rd', 'not-a-hash')).toBe(false);
    expect(await verifyPassword('Passw0rd', '')).toBe(false);
  });
});

describe('密碼強度規則', () => {
  it('長度不足時標記 min_length', () => {
    const result = checkPasswordStrength('Ab1', 8);
    expect(result.valid).toBe(false);
    expect(result.failedRules).toContain('min_length');
  });

  it('剛好達到長度下限時通過', () => {
    expect(checkPasswordStrength('Passw0rd', 8).valid).toBe(true);
  });

  it('缺少數字時標記 requires_digit', () => {
    const result = checkPasswordStrength('OnlyLetters', 8);
    expect(result.valid).toBe(false);
    expect(result.failedRules).toEqual(['requires_digit']);
  });

  it('缺少英文字母時標記 requires_letter', () => {
    const result = checkPasswordStrength('123456789', 8);
    expect(result.valid).toBe(false);
    expect(result.failedRules).toEqual(['requires_letter']);
  });

  it('一次回報所有未通過的規則，而非只回第一個', () => {
    const result = checkPasswordStrength('abc', 8);
    expect(result.failedRules).toContain('min_length');
    expect(result.failedRules).toContain('requires_digit');
    expect(result.failedRules).toHaveLength(2);
  });

  it('超過 bcrypt 有效長度時被拒絕', () => {
    const result = checkPasswordStrength('a1'.repeat(40), 8);
    expect(result.valid).toBe(false);
    expect(result.failedRules).toContain('max_length');
  });

  it('長度下限可由設定注入', () => {
    expect(checkPasswordStrength('Passw0rd', 12).valid).toBe(false);
    expect(checkPasswordStrength('Passw0rdLong', 12).valid).toBe(true);
  });

  it('中文與符號可計入長度，但仍需英數各一', () => {
    expect(checkPasswordStrength('密碼密碼密碼密碼', 8).valid).toBe(false);
    expect(checkPasswordStrength('密碼Passw0rd!', 8).valid).toBe(true);
  });
});

describe('assertPasswordStrength', () => {
  it('通過時不拋出', () => {
    expect(() => assertPasswordStrength('Passw0rd', 8)).not.toThrow();
  });

  it('未通過時拋出 PASSWORD_TOO_WEAK 並附上未通過的規則', () => {
    try {
      assertPasswordStrength('abc', 8);
      expect.unreachable('應該要拋出錯誤');
    } catch (error) {
      const err = error as AppError;
      expect(err).toBeInstanceOf(AppError);
      expect(err.code).toBe(ErrorCode.PASSWORD_TOO_WEAK);
      expect(err.params?.failedRules).toContain('min_length');
      expect(err.params?.minLength).toBe(8);
    }
  });

  it('錯誤內容不含任何顯示文字', () => {
    try {
      assertPasswordStrength('abc', 8);
    } catch (error) {
      const json = JSON.stringify((error as AppError).toPayload());
      expect(/[\u4e00-\u9fff]/.test(json)).toBe(false);
    }
  });
});

describe('一次性密碼', () => {
  it('長度符合指定值', () => {
    expect(generateTemporaryPassword(12)).toHaveLength(12);
    expect(generateTemporaryPassword(16)).toHaveLength(16);
  });

  it('必定同時包含英文字母與數字，可直接通過強度規則', () => {
    for (let i = 0; i < 200; i++) {
      const password = generateTemporaryPassword(12);
      expect(checkPasswordStrength(password, 8).valid, password).toBe(true);
    }
  });

  it('不含易混淆字元 0/O/1/l/I', () => {
    for (let i = 0; i < 200; i++) {
      expect(generateTemporaryPassword(12)).not.toMatch(/[0O1lI]/);
    }
  });

  it('每次產生的值都不同', () => {
    const generated = new Set(Array.from({ length: 200 }, () => generateTemporaryPassword(12)));
    expect(generated.size).toBe(200);
  });

  it('字元不集中於固定位置（已洗牌）', () => {
    // 若未洗牌，第一位永遠是字母、第二位永遠是數字
    const firstChars = Array.from({ length: 200 }, () => generateTemporaryPassword(12)[0]!);
    expect(firstChars.some((c) => /\d/.test(c))).toBe(true);
  });
});
