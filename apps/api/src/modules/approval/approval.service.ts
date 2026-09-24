import {
  ApprovalStepStatus,
  CompensationType,
  DeputyStatus,
  ErrorCode,
  RequestStatus,
  RequestType,
} from '@ams/shared';
import type { ApprovalStep, PrismaClient } from '@prisma/client';
import { AppError } from '../../lib/app-error';
import { datesBetween, toBusinessDate } from '../../lib/datetime';
import type { PrismaTransaction } from '../../lib/prisma';
import { getSettings } from '../../lib/settings';
import { recalculateStatus } from '../attendance/attendance.service';
import { deductMinutes } from '../balance/balance.service';
import { createCompOffFromOvertime } from '../balance/grant.service';
import { assertNever } from '../../lib/exhaustive';
import { finalizeMissingPunch } from '../attendance/missing-punch.service';
import { resolveActingCapacity } from './delegation.service';
import { invalidatePendingSteps } from './expand.service';
import { closeRequest, loadRequestCore, parseRequestType } from './request-registry';

/**
 * 簽核執行。
 *
 * 核准最後一關時的後續處理（請假扣抵、加班補償）與單據狀態變更在同一個交易內：
 * 後續處理失敗，單據不得標記為已核准，關卡也不得標記為已核准。
 */

export interface ActInput {
  stepId: string;
  actorId: string;
  comment?: string;
  /** 僅加班單：核准時數，不得超過申請時數 */
  approvedMinutes?: number;
  now?: Date;
}

export interface ActResult {
  step: ApprovalStep;
  finalized: boolean;
  requestStatus: RequestStatus;
  nextApproverId: string | null;
  requestType: RequestType;
  requestId: string;
  requesterId: string;
}

async function loadActiveStep(tx: PrismaTransaction, stepId: string) {
  const step = await tx.approvalStep.findUnique({ where: { id: stepId } });
  if (!step) throw new AppError(ErrorCode.NOT_FOUND);

  const requestType = parseRequestType(step.requestType);
  const request = await loadRequestCore(tx, requestType, step.requestId);
  if (!request) throw new AppError(ErrorCode.NOT_FOUND);

  if (request.status !== RequestStatus.PENDING) {
    throw new AppError(ErrorCode.REQUEST_ALREADY_CLOSED, { params: { status: request.status } });
  }
  if (step.status !== ApprovalStepStatus.PENDING) {
    throw new AppError(ErrorCode.APPROVAL_STEP_NOT_ACTIVE, { params: { status: step.status } });
  }
  return { step, request, requestType };
}

/**
 * 依單據類型執行最後一關的收尾。
 *
 * 以窮盡式 switch 撰寫：新增單據類型而漏補分支時，assertNever 會讓型別檢查失敗，
 * 不會像先前的二元分派那樣把新型別靜默地當成加班單處理。
 */
async function finalizeByType(
  tx: PrismaTransaction,
  requestType: RequestType,
  requestId: string,
  input: ActInput,
  now: Date,
): Promise<string> {
  switch (requestType) {
    case RequestType.LEAVE:
      return finalizeLeave(tx, requestId, now);
    case RequestType.OVERTIME:
      return finalizeOvertime(tx, requestId, input.approvedMinutes, now);
    case RequestType.MISSING_PUNCH:
      return finalizeMissingPunch(tx, requestId, now);
    default:
      return assertNever(requestType, 'requestType');
  }
}

/** 請假單最後一關：扣抵額度、更新狀態、重算涵蓋日期的出勤。 */
async function finalizeLeave(tx: PrismaTransaction, requestId: string, now: Date) {
  const request = await tx.leaveRequest.findUniqueOrThrow({
    where: { id: requestId },
    include: { leaveType: { select: { deductsBalance: true } } },
  });

  // 有指定代理人但尚未確認時，最後一關不得完成
  if (request.deputyId && request.deputyStatus !== DeputyStatus.ACCEPTED) {
    throw new AppError(ErrorCode.DEPUTY_NOT_CONFIRMED, {
      params: { deputyStatus: request.deputyStatus },
    });
  }

  if (request.leaveType.deductsBalance) {
    await deductMinutes(tx, {
      userId: request.userId,
      leaveTypeId: request.leaveTypeId,
      minutes: request.totalMinutes,
      relatedRequestType: RequestType.LEAVE,
      relatedRequestId: request.id,
      asOf: now,
    });
  }

  await tx.leaveRequest.update({
    where: { id: requestId },
    data: { status: RequestStatus.APPROVED, closedAt: now },
  });

  const dates = datesBetween(toBusinessDate(request.startAt), toBusinessDate(request.endAt));
  for (const date of dates) await recalculateStatus(tx, request.userId, date, now);

  return request.userId;
}

/** 加班單最後一關：記錄核准時數並依補償方式處理。 */
async function finalizeOvertime(
  tx: PrismaTransaction,
  requestId: string,
  approvedMinutes: number | undefined,
  now: Date,
) {
  const request = await tx.overtimeRequest.findUniqueOrThrow({ where: { id: requestId } });
  const minutes = approvedMinutes ?? request.requestedMinutes;

  await tx.overtimeRequest.update({
    where: { id: requestId },
    data: { status: RequestStatus.APPROVED, approvedMinutes: minutes, closedAt: now },
  });

  if (request.compensationType === CompensationType.COMP_OFF && minutes > 0) {
    const settings = await getSettings(tx);
    await createCompOffFromOvertime(tx, {
      userId: request.userId,
      overtimeRequestId: request.id,
      minutes,
      validMonths: settings.compOffValidMonths,
      approvedAt: now,
    });
  }
  return request.userId;
}

export async function approveStep(prisma: PrismaClient, input: ActInput): Promise<ActResult> {
  const now = input.now ?? new Date();

  return prisma.$transaction(async (tx) => {
    const { step, request, requestType } = await loadActiveStep(tx, input.stepId);

    const capacity = await resolveActingCapacity(tx, input.actorId, step, now);
    if (!capacity.allowed) throw new AppError(ErrorCode.FORBIDDEN);

    if (requestType === RequestType.OVERTIME && input.approvedMinutes !== undefined) {
      const { requestedMinutes: requested } = await tx.overtimeRequest.findUniqueOrThrow({
        where: { id: step.requestId },
        select: { requestedMinutes: true },
      });
      if (input.approvedMinutes > requested) {
        throw new AppError(ErrorCode.APPROVED_MINUTES_EXCEED_REQUESTED, {
          params: { requestedMinutes: requested, approvedMinutes: input.approvedMinutes },
        });
      }
      if (input.approvedMinutes !== requested && !input.comment) {
        throw new AppError(ErrorCode.REJECTION_COMMENT_REQUIRED, {
          params: { context: 'adjusted_minutes' },
        });
      }
    }

    const updatedStep = await tx.approvalStep.update({
      where: { id: step.id },
      data: {
        status: ApprovalStepStatus.APPROVED,
        actedById: input.actorId,
        comment: input.comment ?? null,
        actedAt: now,
      },
    });

    const next = await tx.approvalStep.findFirst({
      where: {
        requestType: step.requestType,
        requestId: step.requestId,
        stepOrder: step.stepOrder + 1,
      },
    });

    const base = {
      step: updatedStep,
      requestType,
      requestId: step.requestId,
    };

    if (next) {
      await tx.approvalStep.update({
        where: { id: next.id },
        data: { status: ApprovalStepStatus.PENDING },
      });
      return {
        ...base,
        finalized: false,
        requestStatus: RequestStatus.PENDING,
        nextApproverId: next.approverId,
        requesterId: (request as { userId: string }).userId,
      };
    }

    const requesterId = await finalizeByType(tx, requestType, step.requestId, input, now);

    return {
      ...base,
      finalized: true,
      requestStatus: RequestStatus.APPROVED,
      nextApproverId: null,
      requesterId,
    };
  });
}

export async function rejectStep(
  prisma: PrismaClient,
  input: ActInput & { comment: string },
): Promise<ActResult> {
  const now = input.now ?? new Date();
  if (!input.comment?.trim()) throw new AppError(ErrorCode.REJECTION_COMMENT_REQUIRED);

  return prisma.$transaction(async (tx) => {
    const { step, request, requestType } = await loadActiveStep(tx, input.stepId);
    const capacity = await resolveActingCapacity(tx, input.actorId, step, now);
    if (!capacity.allowed) throw new AppError(ErrorCode.FORBIDDEN);

    const updatedStep = await tx.approvalStep.update({
      where: { id: step.id },
      data: {
        status: ApprovalStepStatus.REJECTED,
        actedById: input.actorId,
        comment: input.comment,
        actedAt: now,
      },
    });
    await invalidatePendingSteps(tx, requestType, step.requestId);

    await closeRequest(tx, requestType, step.requestId, {
      status: RequestStatus.REJECTED,
      closedAt: now,
    });

    return {
      step: updatedStep,
      finalized: true,
      requestStatus: RequestStatus.REJECTED,
      nextApproverId: null,
      requestType,
      requestId: step.requestId,
      requesterId: (request as { userId: string }).userId,
    };
  });
}
