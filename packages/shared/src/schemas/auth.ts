import { z } from 'zod';
import type { Locale, MobilityCountry, Role } from '../enums';
import { localeSchema } from './common';

/** 登入。密碼在此不套用強度規則：舊密碼可能早於規則調整。 */
export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1, '請輸入密碼'),
});
export type LoginInput = z.infer<typeof loginSchema>;

/**
 * 密碼強度規則：長度下限由伺服端設定注入，並要求同時包含英文字母與數字。
 * 前端以相同函式建立 schema，確保兩端提示一致。
 */
export function createPasswordSchema(minLength: number) {
  return z
    .string()
    .min(minLength, `密碼長度至少需 ${minLength} 字元`)
    .max(128, '密碼長度不可超過 128 字元')
    .refine((v) => /[A-Za-z]/.test(v), '密碼必須包含英文字母')
    .refine((v) => /\d/.test(v), '密碼必須包含數字');
}

/** 預設的密碼 schema，供前端在取得伺服端設定前先行使用。 */
export const passwordSchema = createPasswordSchema(8);

/** 變更密碼（已登入，需驗證目前密碼）。 */
export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, '請輸入目前密碼'),
    newPassword: passwordSchema,
  })
  .refine((v) => v.currentPassword !== v.newPassword, {
    message: '新密碼不可與目前密碼相同',
    path: ['newPassword'],
  });
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

/** 首次登入強制更改密碼。此時使用者手上只有一次性密碼。 */
export const completeFirstLoginSchema = changePasswordSchema;

/** 忘記密碼。無論信箱是否存在，回應一律相同。 */
export const forgotPasswordSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
});
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;

/** 以重設權杖設定新密碼。 */
export const resetPasswordSchema = z.object({
  token: z.string().min(1),
  newPassword: passwordSchema,
});
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;

/** 登入成功與 /me 回傳的當前使用者資料。不含任何密碼相關欄位。 */
export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  employeeNo: string;
  role: Role;
  locale: Locale;
  departmentId: string | null;
  departmentName: string | null;
  managerId: string | null;
  mustChangePassword: boolean;
  /** 是否為他人的直屬主管。前端據此決定是否顯示部門檢視入口。 */
  isManager: boolean;
  /** 是否可調整他人班別（管理者，或擁有至少一個有效的調班授權部門）。只影響介面顯示 */
  canAssignShifts: boolean;
  /**
   * 可承辦外派案件的派駐國（管理者為所有國家）。非空時前端顯示外派後台。只影響介面顯示，
   * 伺服端仍逐次檢查。
   */
  mobilityCoordinatorCountries: MobilityCountry[];
}

/** 更新自己的語系偏好。 */
export const updateLocaleSchema = z.object({ locale: localeSchema });
export type UpdateLocaleInput = z.infer<typeof updateLocaleSchema>;
