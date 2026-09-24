import { z } from 'zod';
import { MissingPunchSide, type MissingPunchTimeSource, RequestStatus } from '../enums';
import {
  idSchema,
  isoDateSchema,
  paginationQuerySchema,
  reasonSchema,
  timeOfDaySchema,
  trimmedString,
} from './common';

/**
 * 補卡申請。
 *
 * 時刻是否必填取決於系統設定的補卡時刻來源：自行輸入時必填，
 * 套用班表時由伺服端填入。schema 無法得知當前設定，因此時刻為選填，
 * 「自行輸入卻沒給時刻」由伺服端檢核並回傳明確的錯誤代碼。
 */
export const createMissingPunchRequestSchema = z.object({
  /** 要補卡的業務日期 */
  workDate: isoDateSchema,
  side: z.nativeEnum(MissingPunchSide),
  /** 補登時刻（HH:mm）。套用班表模式時此欄位會被伺服端忽略 */
  punchTime: timeOfDaySchema.optional(),
  reason: trimmedString(500),
});
export type CreateMissingPunchRequestInput = z.infer<typeof createMissingPunchRequestSchema>;

/** 取消補卡申請。管理者處理他人的單據時必須填寫原因。 */
export const cancelMissingPunchRequestSchema = z.object({
  reason: reasonSchema.optional(),
});
export type CancelMissingPunchRequestInput = z.infer<typeof cancelMissingPunchRequestSchema>;

export const listMissingPunchRequestsQuerySchema = paginationQuerySchema.extend({
  userId: idSchema.optional(),
  departmentId: idSchema.optional(),
  status: z.nativeEnum(RequestStatus).optional(),
  from: isoDateSchema.optional(),
  to: isoDateSchema.optional(),
});
export type ListMissingPunchRequestsQuery = z.infer<typeof listMissingPunchRequestsQuerySchema>;

export interface MissingPunchRequestDetail {
  id: string;
  userId: string;
  userName: string;
  departmentName: string | null;
  workDate: string;
  side: MissingPunchSide;
  /** 補登的時間點（ISO 8601）。由伺服端依時刻來源決定 */
  punchAt: string;
  reason: string;
  status: RequestStatus;
  closeReason: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * 送出前的可用次數查詢，讓前端能在送出前顯示剩餘次數並決定是否顯示時刻欄位。
 */
export interface MissingPunchQuota {
  /** 每月上限，0 表示不限 */
  monthlyLimit: number;
  /** 該補卡日期所屬月份已使用的次數（含待簽核中） */
  used: number;
  /** 剩餘次數。不限時為 null */
  remaining: number | null;
  /** 補卡期限天數，0 表示不限 */
  deadlineDays: number;
  /** 補卡時刻的來源，決定前端是否顯示時刻輸入 */
  timeSource: MissingPunchTimeSource;
  /** 套用班表模式時，該日班表對應側別的時刻（HH:mm）；自行輸入模式為 null */
  scheduledTime: string | null;
}
