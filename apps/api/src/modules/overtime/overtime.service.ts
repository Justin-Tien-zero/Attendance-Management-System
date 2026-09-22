import { AuditAction, ErrorCode, RequestStatus, RequestType } from '@ams/shared';
import type { OvertimeRequest, PrismaClient } from '@prisma/client';
import { AppError } from '../../lib/app-error';
import { diffDays, fromBusinessDate, toBusinessDate } from '../../lib/datetime';
import type { PrismaTransaction } from '../../lib/prisma';
import { getSettings } from '../../lib/settings';
import { expandApprovalSteps, invalidatePendingSteps } from '../approval/expand.service';
import { scheduledWindow } from '../attendance/status';
import { getUserSchedule, isWorkingDay } from '../calendar/calendar.service';

type Db = PrismaClient | PrismaTransaction;

const overlaps = (aStart: Date, aEnd: Date, bStart: Date, bEnd: Date) =>
  aStart < bEnd && aEnd > bStart;

/** 加班時段不得與該日正常班表重疊。假日整日皆可加班。 */
async function assertNotOverlappingSchedule(
  db: Db,
  userId: string,
  workDate: string,
  startAt: Date,
  endAt: Date,
) {
  const day = await isWorkingDay(db as PrismaClient, userId, workDate);
  if (!day.isWorkingDay) return;
  const schedule = await getUserSchedule(db as PrismaClient, userId);
  const window = scheduledWindow(workDate, schedule);
  if (overlaps(startAt, endAt, window.start, window.end)) {
    throw new AppError(ErrorCode.OVERTIME_OVERLAPS_SCHEDULE);
  }
}

async function assertNotOverlappingLeave(db: Db, userId: string, startAt: Date, endAt: Date) {
  const conflict = await db.leaveRequest.findFirst({
    where: {
      userId,
      status: { in: [RequestStatus.PENDING, RequestStatus.APPROVED] },
      startAt: { lt: endAt },
      endAt: { gt: startAt },
    },
    select: { id: true },
  });
  if (conflict) {
    throw new AppError(ErrorCode.OVERTIME_OVERLAPS_LEAVE, {
      params: { conflictingRequestId: conflict.id },
    });
  }
}

async function assertNotOverlappingOvertime(db: Db, userId: string, startAt: Date, endAt: Date) {
  const conflict = await db.overtimeRequest.findFirst({
    where: {
      userId,
      status: { in: [RequestStatus.PENDING, RequestStatus.APPROVED] },
      startAt: { lt: endAt },
      endAt: { gt: startAt },
    },
    select: { id: true },
  });
  if (conflict) {
    throw new AppError(ErrorCode.OVERTIME_PERIOD_OVERLAP, {
      params: { conflictingRequestId: conflict.id },
    });
  }
}

/** 單日與單月上限：計入已核准與待簽核的時數（已核准者以核准時數為準）。 */
async function assertWithinLimits(db: Db, userId: string, workDate: string, minutes: number) {
  const settings = await getSettings(db);
  const [y, m] = workDate.split('-').map(Number) as [number, number];
  const mm = String(m).padStart(2, '0');
  const monthStart = `${y}-${mm}-01`;
  const monthEnd = `${y}-${mm}-${new Date(Date.UTC(y, m, 0)).getUTCDate()}`;

  const existing = await db.overtimeRequest.findMany({
    where: {
      userId,
      status: { in: [RequestStatus.PENDING, RequestStatus.APPROVED] },
      workDate: { gte: fromBusinessDate(monthStart), lte: fromBusinessDate(monthEnd) },
    },
    select: { workDate: true, requestedMinutes: true, approvedMinutes: true, status: true },
  });
  const effective = (r: (typeof existing)[number]) =>
    r.status === RequestStatus.APPROVED
      ? (r.approvedMinutes ?? r.requestedMinutes)
      : r.requestedMinutes;

  const dailyTotal =
    existing
      .filter((r) => r.workDate.toISOString().slice(0, 10) === workDate)
      .reduce((s, r) => s + effective(r), 0) + minutes;
  if (settings.overtimeDailyLimitMinutes > 0 && dailyTotal > settings.overtimeDailyLimitMinutes) {
    throw new AppError(ErrorCode.OVERTIME_DAILY_LIMIT_EXCEEDED, {
      params: { limitMinutes: settings.overtimeDailyLimitMinutes, totalMinutes: dailyTotal },
    });
  }

  const monthlyTotal = existing.reduce((s, r) => s + effective(r), 0) + minutes;
  if (
    settings.overtimeMonthlyLimitMinutes > 0 &&
    monthlyTotal > settings.overtimeMonthlyLimitMinutes
  ) {
    throw new AppError(ErrorCode.OVERTIME_MONTHLY_LIMIT_EXCEEDED, {
      params: { limitMinutes: settings.overtimeMonthlyLimitMinutes, totalMinutes: monthlyTotal },
    });
  }
}

export interface CreateOvertimeInput {
  userId: string;
  startAt: Date;
  endAt: Date;
  reason: string;
  compensationType: string;
  now?: Date;
}

/** 建立加班單並展開簽核關卡。 */
export async function createOvertimeRequest(
  prisma: PrismaClient,
  input: CreateOvertimeInput,
): Promise<OvertimeRequest> {
  const now = input.now ?? new Date();
  if (input.endAt <= input.startAt) throw new AppError(ErrorCode.INVALID_TIME_RANGE);

  const settings = await getSettings(prisma);
  const workDate = toBusinessDate(input.startAt);
  const daysAhead = diffDays(toBusinessDate(now), workDate);
  if (daysAhead > settings.overtimeMaxFutureDays) {
    throw new AppError(ErrorCode.OVERTIME_DATE_OUT_OF_RANGE, {
      params: { maxFutureDays: settings.overtimeMaxFutureDays },
    });
  }

  const requestedMinutes = Math.round((input.endAt.getTime() - input.startAt.getTime()) / 60_000);

  await assertNotOverlappingSchedule(prisma, input.userId, workDate, input.startAt, input.endAt);
  await assertNotOverlappingLeave(prisma, input.userId, input.startAt, input.endAt);
  await assertNotOverlappingOvertime(prisma, input.userId, input.startAt, input.endAt);
  await assertWithinLimits(prisma, input.userId, workDate, requestedMinutes);

  return prisma.$transaction(async (tx) => {
    const request = await tx.overtimeRequest.create({
      data: {
        userId: input.userId,
        workDate: fromBusinessDate(workDate),
        startAt: input.startAt,
        endAt: input.endAt,
        requestedMinutes,
        compensationType: input.compensationType,
        reason: input.reason,
        status: RequestStatus.PENDING,
      },
    });
    await expandApprovalSteps(tx, {
      requestType: RequestType.OVERTIME,
      requestId: request.id,
      requesterId: input.userId,
      leaveTypeId: null,
      minutes: requestedMinutes,
    });
    return request;
  });
}

/** 申請人取消待簽核的加班單。 */
export async function cancelOvertimeRequest(
  prisma: PrismaClient,
  request: OvertimeRequest,
  actorId: string,
): Promise<OvertimeRequest> {
  if (request.userId !== actorId) throw new AppError(ErrorCode.FORBIDDEN);
  if (request.status !== RequestStatus.PENDING) {
    throw new AppError(ErrorCode.NOT_CANCELLABLE, { params: { status: request.status } });
  }
  return prisma.$transaction(async (tx) => {
    await invalidatePendingSteps(tx, RequestType.OVERTIME, request.id);
    return tx.overtimeRequest.update({
      where: { id: request.id },
      data: { status: RequestStatus.CANCELLED, closedAt: new Date() },
    });
  });
}

/**
 * 管理者撤銷已核准的加班單。曾轉入補休者一併扣回；補休已被使用則拒絕。
 */
export async function revokeOvertimeRequest(
  prisma: PrismaClient,
  request: OvertimeRequest,
  actorId: string,
  reason: string,
): Promise<OvertimeRequest> {
  if (request.status !== RequestStatus.APPROVED) {
    throw new AppError(ErrorCode.NOT_CANCELLABLE, { params: { status: request.status } });
  }

  return prisma.$transaction(async (tx) => {
    const balance = await tx.leaveBalance.findUnique({
      where: { sourceOvertimeRequestId: request.id },
    });
    if (balance) {
      if (balance.usedMinutes > 0) {
        throw new AppError(ErrorCode.COMP_OFF_ALREADY_USED, {
          params: { usedMinutes: balance.usedMinutes },
        });
      }
      // 扣回：把額度標記為失效並記錄分類帳，保留紀錄供稽核
      await tx.leaveBalance.update({
        where: { id: balance.id },
        data: { isForfeited: true, forfeitedAt: new Date(), forfeitedMinutes: 0 },
      });
      await tx.leaveBalanceTransaction.create({
        data: {
          balanceId: balance.id,
          userId: balance.userId,
          leaveTypeId: balance.leaveTypeId,
          type: 'forfeiture',
          deltaMinutes: -balance.grantedMinutes,
          reason: 'overtime_revoked',
          operatorId: actorId,
          relatedRequestType: RequestType.OVERTIME,
          relatedRequestId: request.id,
        },
      });
    }

    await tx.auditLog.create({
      data: {
        actorId,
        action: AuditAction.OVERTIME_REVOKED,
        entityType: 'overtime_request',
        entityId: request.id,
        reason,
      },
    });

    return tx.overtimeRequest.update({
      where: { id: request.id },
      data: {
        status: RequestStatus.REVOKED,
        revokedReason: reason,
        revokedById: actorId,
        closedAt: new Date(),
      },
    });
  });
}
