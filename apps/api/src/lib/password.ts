import { ErrorCode } from '@ams/shared';
import bcrypt from 'bcryptjs';
import { AppError } from './app-error';

/**
 * 密碼雜湊。
 *
 * 以 bcrypt 加鹽單向雜湊。成本因子 12 在現行硬體上約需 200-300ms，
 * 足以拖慢暴力破解，又不至於拖累正常登入。
 *
 * 密碼一律不以明文或可逆加密形式儲存，也絕不寫入任何紀錄。
 */
// 測試環境降低成本因子：整合測試每個案例都要登入，cost 12 會讓整套測試慢上數倍
const BCRYPT_COST = process.env.NODE_ENV === 'test' ? 4 : 12;

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, BCRYPT_COST);
}

/**
 * 比對密碼。
 *
 * 即使雜湊值格式不正確也回傳 false 而非拋出，避免以錯誤型別區分帳號是否存在。
 */
export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  try {
    return await bcrypt.compare(plain, hash);
  } catch {
    return false;
  }
}

/** 產生一次性密碼，供新帳號與重設密碼使用。 */
export function generateTemporaryPassword(length = 12): string {
  // 排除易混淆字元（0/O、1/l/I），並保證同時含英文字母與數字以符合強度規則
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz';
  const digits = '23456789';
  const all = letters + digits;

  const bytes = new Uint32Array(length);
  crypto.getRandomValues(bytes);

  const chars: string[] = [];
  // 前兩位固定各取一個字母與數字，確保強度規則必定通過
  chars.push(letters[bytes[0]! % letters.length]!);
  chars.push(digits[bytes[1]! % digits.length]!);
  for (let i = 2; i < length; i++) {
    chars.push(all[bytes[i]! % all.length]!);
  }

  // 洗牌，避免固定位置洩漏組成規則
  const shuffle = new Uint32Array(length);
  crypto.getRandomValues(shuffle);
  for (let i = length - 1; i > 0; i--) {
    const j = shuffle[i]! % (i + 1);
    [chars[i], chars[j]] = [chars[j]!, chars[i]!];
  }

  return chars.join('');
}

/** 密碼未通過的強度規則。 */
export type PasswordRule = 'min_length' | 'requires_letter' | 'requires_digit' | 'max_length';

export interface PasswordStrengthResult {
  valid: boolean;
  /** 未通過的規則，依檢查順序排列 */
  failedRules: PasswordRule[];
}

/** 密碼長度上限。bcrypt 只取前 72 位元組，超長密碼沒有額外安全效益。 */
const MAX_PASSWORD_LENGTH = 72;

/**
 * 檢查密碼強度。
 *
 * 規則：長度下限（由設定注入）、長度上限、必須同時包含英文字母與數字。
 * 回傳所有未通過的規則而非只回第一個，讓前端能一次列出所有問題。
 */
export function checkPasswordStrength(password: string, minLength: number): PasswordStrengthResult {
  const failedRules: PasswordRule[] = [];

  if (password.length < minLength) failedRules.push('min_length');
  if (password.length > MAX_PASSWORD_LENGTH) failedRules.push('max_length');
  if (!/[A-Za-z]/.test(password)) failedRules.push('requires_letter');
  if (!/\d/.test(password)) failedRules.push('requires_digit');

  return { valid: failedRules.length === 0, failedRules };
}

/**
 * 檢查密碼強度，未通過時拋出帶有未通過規則的錯誤。
 *
 * params 只含規則代碼與門檻值，不含任何顯示文字 —— 訊息由前端翻譯。
 */
export function assertPasswordStrength(password: string, minLength: number): void {
  const result = checkPasswordStrength(password, minLength);
  if (result.valid) return;

  throw new AppError(ErrorCode.PASSWORD_TOO_WEAK, {
    params: {
      failedRules: result.failedRules,
      minLength,
      maxLength: MAX_PASSWORD_LENGTH,
    },
  });
}
