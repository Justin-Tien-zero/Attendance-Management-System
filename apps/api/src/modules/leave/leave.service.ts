import {
  AuditAction,
  DeputyStatus,
  ErrorCode,
  LeaveUnit,
  RequestStatus,
  RequestType,
  UserStatus,
  type LeaveDurationPreview,
} from '@ams/shared';
import type { LeaveRequest, PrismaClient } from '@prisma/client';
import { AppError } from '../../lib/app-error';
import { datesBetween, diffDays, toBusinessDate } from '../../lib/datetime';
import type { PrismaTransaction } from '../../lib/prisma';
import { getSettings } from '../../lib/settings';
import { expandApprovalSteps, invalidatePendingSteps } from '../approval/expand.service';
import { recalculateStatus } from '../attendance/attendance.service';
import { refundDeductions, totalAvailableMinutes } from '../balance/balance.service';
import { getHolidayMap, getScheduleResolver } from '../calendar/calendar.service';
import { resolveWorkingDay } from '../calendar/workday';
import { computeLeaveDuration } from './duration';
import { resolveLeaveWindow, type LeavePeriodRequest } from './unit';

type Db = PrismaClient | PrismaTransaction;

/** 依班表與行事曆換算請假時數。 */
export async function calculateDuration(db: Db, userId: string, startAt: Date, endAt: Date) {
  const from = toBusinessDate(new Date(startAt.getTime() - 24 * 60 * 60_000));
  const to = toBusinessDate(endAt);
  const [scheduleOn, holidays] = await Promise.all([
    getScheduleResolver(db, userId, from, to),
    getHolidayMap(db, from, to),
  ]);
  const days = new Map(
    datesBetween(from, to).map((date) => [
      date,
      resolveWorkingDay(date, scheduleOn(date), holidays.get(date) ?? null),
    ]),
  );
  return computeLeaveDuration(startAt, endAt, scheduleOn, days);
}

/** 其他待簽核假單已佔用的時數，避免同一額度被多張待簽假單重複超領。 */
export async function reservedMinutes(
  db: Db,
  userId: string,
  leaveTypeId: string,
  excludeRequestId?: string,
): Promise<number> {
  const pending = await db.leaveRequest.findMany({
    where: {
      userId,
      leaveTypeId,
      status: RequestStatus.PENDING,
      ...(excludeRequestId ? { id: { not: excludeRequestId } } : {}),
    },
    select: { totalMinutes: true },
  });
  return pending.reduce((sum, r) => sum + r.totalMinutes, 0);
}

/**
 * 依請假單位推導實際起訖時間。
 *
 * 只有小時假採用使用者輸入的時刻，其餘一律由班表決定，
 * 因此建立與試算都必須走這裡，兩邊才不會算出不同的期間。
 */
export async function resolvePeriod(
  db: Db,
  userId: string,
  request: LeavePeriodRequest,
): Promise<{ startAt: Date; endAt: Date }> {
  const scheduleOn = await getScheduleResolver(
    db,
    userId,
    request.startDate,
    request.endDate ?? request.startDate,
  );
  return resolveLeaveWindow(request, scheduleOn);
}

/** 檢核請假單位是否在該假別的允許清單內。 */
function assertUnitAllowed(leaveType: { allowedUnits: string[] }, unit: LeaveUnit): void {
  if (!leaveType.allowedUnits.includes(unit)) {
    throw new AppError(ErrorCode.LEAVE_UNIT_NOT_ALLOWED, {
      params: { unit, allowedUnits: leaveType.allowedUnits },
    });
  }
}

/**
 * 時數檢核。
 *
 * 下限一律適用；「必須是最小單位的倍數」只在小時假時套用——整天與半天的時數
 * 由班表決定而非使用者輸入，休息不在正中央時半天可能是 2 小時 30 分，
 * 若仍要求整除會讓合理的班表設定無法請半天。
 */
function assertDurationAllowed(
  leaveType: { minimumLeaveMinutes: number; minimumUnitMinutes: number },
  unit: LeaveUnit,
  totalMinutes: number,
): void {
  if (totalMinutes < leaveType.minimumLeaveMinutes) {
    throw new AppError(ErrorCode.BELOW_MINIMUM_LEAVE_MINUTES, {
      params: { minimumLeaveMinutes: leaveType.minimumLeaveMinutes, totalMinutes },
    });
  }
  if (unit === LeaveUnit.HOURLY && totalMinutes % leaveType.minimumUnitMinutes !== 0) {
    throw new AppError(ErrorCode.BELOW_MINIMUM_UNIT, {
      params: { minimumUnitMinutes: leaveType.minimumUnitMinutes, totalMinutes },
    });
  }
}

/** 送單前試算：時數、可用額度與是否足夠。 */
export async function previewLeave(
  db: Db,
  userId: string,
  leaveTypeId: string,
  request: LeavePeriodRequest,
): Promise<LeaveDurationPreview> {
  const leaveType = await db.leaveType.findUnique({ where: { id: leaveTypeId } });
  if (!leaveType) throw new AppError(ErrorCode.NOT_FOUND, { params: { field: 'leaveTypeId' } });

  const { startAt, endAt } = await resolvePeriod(db, userId, request);
  const duration = await calculateDuration(db, userId, startAt, endAt);
  const period = { startAt: startAt.toISOString(), endAt: endAt.toISOString() };

  if (!leaveType.deductsBalance) {
    return { ...period, ...duration, availableMinutes: null, reservedMinutes: 0, sufficient: true };
  }
  const [available, reserved] = await Promise.all([
    totalAvailableMinutes(db, userId, leaveTypeId),
    reservedMinutes(db, userId, leaveTypeId),
  ]);
  return {
    ...period,
    ...duration,
    availableMinutes: available,
    reservedMinutes: reserved,
    sufficient: available - reserved >= duration.totalMinutes,
  };
}

/** 檢查時段是否與既有的待簽核或已核准假單重疊。 */
export async function assertNoOverlap(
  db: Db,
  userId: string,
  startAt: Date,
  endAt: Date,
  excludeRequestId?: string,
): Promise<void> {
  const conflict = await db.leaveRequest.findFirst({
    where: {
      userId,
      status: { in: [RequestStatus.PENDING, RequestStatus.APPROVED] },
      startAt: { lt: endAt },
      endAt: { gt: startAt },
      ...(excludeRequestId ? { id: { not: excludeRequestId } } : {}),
    },
    select: { id: true },
  });
  if (conflict) {
    throw new AppError(ErrorCode.LEAVE_PERIOD_OVERLAP, {
      params: { conflictingRequestId: conflict.id },
    });
  }
}

/** 檢查代理人的合法性與是否必填。 */
export async function validateDeputy(
  db: Db,
  requesterId: string,
  deputyId: string | undefined,
  totalMinutes: number,
): Promise<void> {
  const settings = await getSettings(db);
  const required =
    settings.deputyRequired && totalMinutes > settings.deputyRequiredThresholdMinutes;

  if (!deputyId) {
    if (required) {
      throw new AppError(ErrorCode.DEPUTY_REQUIRED, {
        params: { thresholdMinutes: settings.deputyRequiredThresholdMinutes },
      });
    }
    return;
  }

  if (deputyId === requesterId) throw new AppError(ErrorCode.DEPUTY_CANNOT_BE_SELF);
  const deputy = await db.user.findUnique({ where: { id: deputyId }, select: { status: true } });
  if (!deputy || deputy.status !== UserStatus.ACTIVE) {
    throw new AppError(ErrorCode.DEPUTY_MUST_BE_ACTIVE);
  }
}

export interface CreateLeaveInput extends LeavePeriodRequest {
  userId: string;
  leaveTypeId: string;
  reason: string;
  deputyId?: string;
  attachmentId?: string;
  /** 管理者代為建立：略過提前申請天數限制，並記錄操作者與原因 */
  createdByAdminId?: string;
  adminReason?: string;
  now?: Date;
}

/**
 * 建立請假單並展開簽核關卡。
 *
 * 所有檢核與寫入在同一個交易內完成：單據、關卡、代理狀態要嘛全部成立，要嘛全部不成立。
 * 額度此時只做可用餘額檢核，實際扣抵發生在最後一關核准時。
 */
export async function createLeaveRequest(
  prisma: PrismaClient,
  input: CreateLeaveInput,
): Promise<LeaveRequest> {
  const now = input.now ?? new Date();

  const leaveType = await prisma.leaveType.findUnique({ where: { id: input.leaveTypeId } });
  if (!leaveType || !leaveType.isActive) {
    throw new AppError(ErrorCode.NOT_FOUND, { params: { field: 'leaveTypeId' } });
  }
  assertUnitAllowed(leaveType, input.unit);

  // 起訖時間一律由伺服端依單位與班表推導，之後所有檢查與寫入都以它為準
  const { startAt, endAt } = await resolvePeriod(prisma, input.userId, input);
  if (endAt <= startAt) throw new AppError(ErrorCode.INVALID_TIME_RANGE);

  const { totalMinutes } = await calculateDuration(prisma, input.userId, startAt, endAt);
  if (totalMinutes <= 0) throw new AppError(ErrorCode.ZERO_LEAVE_DURATION);
  assertDurationAllowed(leaveType, input.unit, totalMinutes);

  // 提前申請天數：管理者代建不受此限
  if (!input.createdByAdminId && leaveType.requiredDaysInAdvance > 0) {
    const daysAhead = diffDays(toBusinessDate(now), toBusinessDate(startAt));
    if (daysAhead < leaveType.requiredDaysInAdvance) {
      throw new AppError(ErrorCode.INSUFFICIENT_ADVANCE_NOTICE, {
        params: { requiredDaysInAdvance: leaveType.requiredDaysInAdvance, daysAhead },
      });
    }
  }

  if (leaveType.requiresAttachment && !input.attachmentId) {
    throw new AppError(ErrorCode.ATTACHMENT_REQUIRED);
  }

  await assertNoOverlap(prisma, input.userId, startAt, endAt);
  await validateDeputy(prisma, input.userId, input.deputyId, totalMinutes);

  if (leaveType.deductsBalance) {
    const [available, reserved] = await Promise.all([
      totalAvailableMinutes(prisma, input.userId, input.leaveTypeId, now),
      reservedMinutes(prisma, input.userId, input.leaveTypeId),
    ]);
    if (available - reserved < totalMinutes) {
      throw new AppError(ErrorCode.INSUFFICIENT_BALANCE, {
        params: { availableMinutes: available - reserved, requestedMinutes: totalMinutes },
      });
    }
  }

  return prisma.$transaction(async (tx) => {
    const request = await tx.leaveRequest.create({
      data: {
        userId: input.userId,
        leaveTypeId: input.leaveTypeId,
        unit: input.unit,
        startAt,
        endAt,
        totalMinutes,
        reason: input.reason,
        status: RequestStatus.PENDING,
        deputyId: input.deputyId ?? null,
        deputyStatus: input.deputyId ? DeputyStatus.PENDING : null,
        attachmentId: input.attachmentId ?? null,
        createdByAdminId: input.createdByAdminId ?? null,
        adminReason: input.adminReason ?? null,
      },
    });

    await expandApprovalSteps(tx, {
      requestType: RequestType.LEAVE,
      requestId: request.id,
      requesterId: input.userId,
      leaveTypeId: input.leaveTypeId,
      minutes: totalMinutes,
    });

    if (input.createdByAdminId) {
      await tx.auditLog.create({
        data: {
          actorId: input.createdByAdminId,
          action: AuditAction.LEAVE_CREATED_BY_ADMIN,
          entityType: 'leave_request',
          entityId: request.id,
          reason: input.adminReason ?? null,
        },
      });
    }

    return request;
  });
}

/**
 * 取消請假單。
 *
 * 待簽核：申請人可取消，關卡一併失效。
 * 已核准且未開始：申請人可取消，已扣抵的額度全額回補。
 * 已核准且已開始：僅管理者可處理，且必須填寫原因。
 */
export async function cancelLeaveRequest(
  prisma: PrismaClient,
  request: LeaveRequest,
  actor: { userId: string; isAdmin: boolean },
  reason: string | undefined,
  now: Date = new Date(),
): Promise<LeaveRequest> {
  if (request.status === RequestStatus.PENDING) {
    if (request.userId !== actor.userId && !actor.isAdmin) throw new AppError(ErrorCode.FORBIDDEN);
  } else if (request.status === RequestStatus.APPROVED) {
    const started = request.startAt <= now;
    if (started && !actor.isAdmin) throw new AppError(ErrorCode.CANCELLATION_REQUIRES_ADMIN);
    if (!started && request.userId !== actor.userId && !actor.isAdmin) {
      throw new AppError(ErrorCode.FORBIDDEN);
    }
    if (started && !reason) throw new AppError(ErrorCode.ADJUSTMENT_REASON_REQUIRED);
  } else {
    throw new AppError(ErrorCode.NOT_CANCELLABLE, { params: { status: request.status } });
  }

  const wasApproved = request.status === RequestStatus.APPROVED;

  return prisma.$transaction(async (tx) => {
    await invalidatePendingSteps(tx, RequestType.LEAVE, request.id);
    if (wasApproved) await refundDeductions(tx, RequestType.LEAVE, request.id);

    const updated = await tx.leaveRequest.update({
      where: { id: request.id },
      data: { status: RequestStatus.CANCELLED, closedAt: now, closeReason: reason ?? null },
    });

    if (actor.isAdmin && request.userId !== actor.userId) {
      await tx.auditLog.create({
        data: {
          actorId: actor.userId,
          action: AuditAction.LEAVE_CANCELLED_BY_ADMIN,
          entityType: 'leave_request',
          entityId: request.id,
          reason: reason ?? null,
        },
      });
    }

    // 假單消失後，涵蓋日期的出勤判定需重算
    if (wasApproved) {
      const { datesBetween } = await import('../../lib/datetime');
      for (const date of datesBetween(
        toBusinessDate(request.startAt),
        toBusinessDate(request.endAt),
      )) {
        await recalculateStatus(tx, request.userId, date, now);
      }
    }

    return updated;
  });
}
