import { z } from 'zod';
import { AnnualLeaveExpiryMode, EmailTemplate, MissingPunchTimeSource } from '../enums';
import { paginationQuerySchema } from './common';

/**
 * 系統設定。
 *
 * 這些是各公司政策不同、需要管理者自行調整的值，因此存於資料庫而非環境變數。
 * 環境變數只放部署層級的設定（連線、密鑰、上限保護）。
 */
export const systemSettingsSchema = z.object({
  /** 特休到期時的處理模式 */
  annualLeaveExpiryMode: z.nativeEnum(AnnualLeaveExpiryMode),
  /** 補休自核准日起算的有效月數 */
  compOffValidMonths: z.coerce.number().int().min(1).max(36),
  /** 單日加班時數上限（分鐘） */
  overtimeDailyLimitMinutes: z.coerce
    .number()
    .int()
    .min(0)
    .max(24 * 60),
  /** 單月加班時數上限（分鐘） */
  overtimeMonthlyLimitMinutes: z.coerce
    .number()
    .int()
    .min(0)
    .max(31 * 24 * 60),
  /** 加班單可申請的未來天數上限 */
  overtimeMaxFutureDays: z.coerce.number().int().min(0).max(365),
  /** 是否強制指定代理人 */
  deputyRequired: z.boolean(),
  /** 強制指定代理人的請假時數門檻（分鐘）。超過此值才強制 */
  deputyRequiredThresholdMinutes: z.coerce
    .number()
    .int()
    .min(0)
    .max(365 * 24 * 60),
  /** 補卡期限：補卡日期與送出日期相差的天數上限。0 表示不限 */
  missingPunchDeadlineDays: z.coerce.number().int().min(0).max(365),
  /** 每月自助補卡次數上限。0 表示不限 */
  missingPunchMonthlyLimit: z.coerce.number().int().min(0).max(31),
  /** 補卡時刻的來源：自行輸入或一律套用班表時刻 */
  missingPunchTimeSource: z.nativeEnum(MissingPunchTimeSource),
});
export type SystemSettingsInput = z.infer<typeof systemSettingsSchema>;

export const updateSystemSettingsSchema = systemSettingsSchema.partial();
export type UpdateSystemSettingsInput = z.infer<typeof updateSystemSettingsSchema>;

export interface SystemSettingsDetail extends SystemSettingsInput {
  updatedAt: string;
  updatedById: string | null;
  updatedByName: string | null;
}

/** 寄送紀錄查詢。 */
export const listEmailLogsQuerySchema = paginationQuerySchema.extend({
  recipient: z.string().trim().max(200).optional(),
  status: z.enum(['sent', 'failed']).optional(),
  // 模板限定為列舉成員：這個參數直接進資料庫查詢條件，
  // 放行任意字串等於讓無效值靜默回傳空清單，而不是明確被拒
  template: z.nativeEnum(EmailTemplate).optional(),
});
export type ListEmailLogsQuery = z.infer<typeof listEmailLogsQuerySchema>;

export interface EmailLogDetail {
  id: string;
  recipient: string;
  template: string;
  locale: string;
  status: 'sent' | 'failed';
  errorMessage: string | null;
  relatedRequestType: string | null;
  relatedRequestId: string | null;
  sentAt: string | null;
  createdAt: string;
  /**
   * 這筆紀錄是否可重送。由伺服端依實際的重送檢核逐筆計算，介面只讀這個結果。
   *
   * 不可讓前端自行依模板推導：重送資格有兩個條件（模板攜帶機密、或內容已不存在），
   * 而清單刻意不回傳郵件內容，前端拿不到第二個條件所需的資訊。
   */
  canResend: boolean;
}

/** 特休年資級距。以資料表儲存而非寫死，修法時可新增一組生效日。 */
export interface AnnualLeaveTier {
  id: string;
  /** 年資下限（月） */
  minServiceMonths: number;
  /** 年資上限（月），null 表示無上限 */
  maxServiceMonths: number | null;
  /** 核給天數 */
  grantedDays: number;
  /** 超過上限後每滿一年加給的天數 */
  incrementDaysPerYear: number | null;
  /** 加給的天數上限 */
  maxDays: number | null;
  effectiveFrom: string;
}
