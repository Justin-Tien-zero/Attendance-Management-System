import { z } from 'zod';
import { type ApprovalStepStatus, type MissingPunchSide, RequestType } from '../enums';
import {
  commentSchema,
  idSchema,
  isoDateSchema,
  paginationQuerySchema,
  reasonSchema,
} from './common';

/**
 * 簽核規則。以適用範圍與時數區間決定關卡數。
 * 範圍欄位為 null 表示不限，區間上下限為 null 表示無界。
 */
const approvalFlowRuleBase = z.object({
  name: z.string().trim().min(1).max(100),
  requestType: z.nativeEnum(RequestType),
  leaveTypeId: idSchema.nullable().optional(),
  departmentId: idSchema.nullable().optional(),
  minMinutes: z.coerce.number().int().min(0).nullable().optional(),
  maxMinutes: z.coerce.number().int().min(0).nullable().optional(),
  requiredSteps: z.coerce.number().int().min(1).max(5),
});

export const approvalFlowRuleSchema = approvalFlowRuleBase
  .refine((v) => v.minMinutes == null || v.maxMinutes == null || v.maxMinutes >= v.minMinutes, {
    message: '區間上限不得小於下限',
    path: ['maxMinutes'],
  })
  .refine((v) => v.requestType === RequestType.LEAVE || v.leaveTypeId == null, {
    message: '加班規則不可指定假別',
    path: ['leaveTypeId'],
  });
export type ApprovalFlowRuleInput = z.infer<typeof approvalFlowRuleSchema>;

/** 修改規則：所有欄位選填。區間順序由伺服端在合併現值後檢查。 */
export const updateApprovalFlowRuleSchema = approvalFlowRuleBase.partial();
export type UpdateApprovalFlowRuleInput = z.infer<typeof updateApprovalFlowRuleSchema>;

export interface ApprovalFlowRuleDetail {
  id: string;
  name: string;
  requestType: RequestType;
  leaveTypeId: string | null;
  leaveTypeCode: string | null;
  departmentId: string | null;
  departmentName: string | null;
  minMinutes: number | null;
  maxMinutes: number | null;
  requiredSteps: number;
  /** 預設規則適用於所有情況，不可刪除 */
  isDefault: boolean;
}

/** 核准。加班單可一併調整核准時數。 */
export const approveSchema = z.object({
  comment: commentSchema,
  /** 僅加班單適用。不得超過申請時數，且調整時必須填寫意見 */
  approvedMinutes: z.coerce.number().int().min(1).optional(),
});
export type ApproveInput = z.infer<typeof approveSchema>;

/** 駁回。意見必填。 */
export const rejectSchema = z.object({
  comment: z.string().trim().min(1, '駁回時必須填寫意見').max(500),
});
export type RejectInput = z.infer<typeof rejectSchema>;

/** 批次核准。僅支援核准，駁回需逐筆填寫意見。 */
export const batchApproveSchema = z.object({
  stepIds: z.array(idSchema).min(1).max(50),
  comment: commentSchema,
});
export type BatchApproveInput = z.infer<typeof batchApproveSchema>;

export interface BatchApproveResult {
  succeeded: string[];
  failed: { stepId: string; code: string; params?: Record<string, unknown> }[];
}

/** 管理者改派待簽關卡的簽核人。 */
export const reassignApproverSchema = z.object({
  approverId: idSchema,
  reason: reasonSchema,
});
export type ReassignApproverInput = z.infer<typeof reassignApproverSchema>;

export const listPendingApprovalsQuerySchema = paginationQuerySchema.extend({
  requestType: z.nativeEnum(RequestType).optional(),
  requesterId: idSchema.optional(),
  from: isoDateSchema.optional(),
  to: isoDateSchema.optional(),
});
export type ListPendingApprovalsQuery = z.infer<typeof listPendingApprovalsQuerySchema>;

/** 待簽清單的項目。 */
export interface PendingApprovalItem {
  stepId: string;
  requestType: RequestType;
  requestId: string;
  requesterId: string;
  requesterName: string;
  departmentName: string | null;
  /** 請假為假別代碼，加班為 null */
  leaveTypeCode: string | null;
  startAt: string;
  endAt: string;
  minutes: number;
  stepOrder: number;
  totalSteps: number;
  submittedAt: string;
  /** 補卡單的側別；其餘單據為 undefined */
  missingPunchSide?: MissingPunchSide;
  /** 補卡單要補的業務日期；其餘單據為 undefined */
  workDate?: string;
  /** 因原簽核人請假而轉派給自己時為 true */
  isDelegated: boolean;
  /** 代理簽核時顯示原指定簽核人 */
  onBehalfOfId: string | null;
  onBehalfOfName: string | null;
}

/** 簽核歷程的單一關卡。 */
export interface ApprovalStepDetail {
  id: string;
  stepOrder: number;
  status: ApprovalStepStatus;
  /** 原指定簽核人 */
  approverId: string;
  approverName: string;
  /** 實際執行簽核者。代理簽核時與 approverId 不同 */
  actedById: string | null;
  actedByName: string | null;
  comment: string | null;
  actedAt: string | null;
}
