import {
  ApprovalStepStatus,
  ErrorCode,
  type ApprovalPathSource,
  type RequestType,
} from '@ams/shared';
import type { PrismaClient } from '@prisma/client';
import { AppError } from '../../lib/app-error';
import type { PrismaTransaction } from '../../lib/prisma';
import { resolveApprovers } from './approver-resolution';
import { pickRule } from './rule-matching';

type Db = PrismaClient | PrismaTransaction;

export interface ExpandInput {
  requestType: RequestType;
  requestId: string;
  requesterId: string;
  /** 僅請假單用於規則比對；其餘單據為 null */
  leaveTypeId?: string | null;
  /** 用於規則的時數區間比對。補卡沒有時數概念，以 0 參與比對 */
  minutes?: number;
}

/**
 * 送單時一次展開全部簽核關卡。
 *
 * 分工：規則決定「走幾關」，簽核路徑決定「每一關是誰」。
 * 第一關立即為待簽、其餘為等待中。
 * 必須在建立單據的同一個交易內呼叫，避免單據存在卻沒有關卡。
 */
export async function expandApprovalSteps(
  tx: Db,
  input: ExpandInput,
): Promise<{ approverIds: string[]; requiredSteps: number; source: ApprovalPathSource }> {
  const requester = await tx.user.findUnique({
    where: { id: input.requesterId },
    select: { departmentId: true },
  });
  if (!requester) throw new AppError(ErrorCode.NOT_FOUND, { params: { field: 'requesterId' } });

  const rules = await tx.approvalFlowRule.findMany({ where: { requestType: input.requestType } });
  const rule = pickRule(rules, {
    requestType: input.requestType,
    leaveTypeId: input.leaveTypeId ?? null,
    departmentId: requester.departmentId,
    minutes: input.minutes ?? 0,
  });
  if (!rule) throw new AppError(ErrorCode.NOT_FOUND, { params: { resource: 'approval_rule' } });

  const { approverIds, source } = await resolveApprovers(tx, {
    requesterId: input.requesterId,
    departmentId: requester.departmentId,
    requiredSteps: rule.requiredSteps,
  });

  await tx.approvalStep.createMany({
    data: approverIds.map((approverId, index) => ({
      requestType: input.requestType,
      requestId: input.requestId,
      stepOrder: index + 1,
      approverId,
      // 記下本次的來源：兩套機制並存期間，不記的話沒人能判斷一張單為何走了那條路
      pathSource: source,
      status: index === 0 ? ApprovalStepStatus.PENDING : ApprovalStepStatus.WAITING,
    })),
  });

  return { approverIds, requiredSteps: rule.requiredSteps, source };
}

/** 單據結案（駁回、取消、撤銷）時，讓尚未進行的關卡一併失效。 */
export async function invalidatePendingSteps(
  tx: Db,
  requestType: RequestType,
  requestId: string,
): Promise<number> {
  const result = await tx.approvalStep.updateMany({
    where: {
      requestType,
      requestId,
      status: { in: [ApprovalStepStatus.WAITING, ApprovalStepStatus.PENDING] },
    },
    data: { status: ApprovalStepStatus.INVALIDATED },
  });
  return result.count;
}
