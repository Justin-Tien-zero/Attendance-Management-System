import {
  AnnualLeaveExpiryMode,
  BalanceSource,
  BalanceTransactionType,
  ErrorCode,
  LeaveTypeCode,
} from '@ams/shared';
import type { PrismaClient } from '@prisma/client';
import { AppError } from '../../lib/app-error';
import {
  addDays,
  businessDateToString,
  fromBusinessDate,
  toBusinessDate,
} from '../../lib/datetime';
import type { PrismaTransaction } from '../../lib/prisma';
import { getUserSchedule } from '../calendar/calendar.service';
import { dailyWorkMinutes } from '../calendar/workday';
import { addMonths, defaultAnnualExpiry, statutoryGrantDates, type TierSpec } from './annual-leave';
import { availableMinutes, writeLedger } from './balance.service';

type Db = PrismaClient | PrismaTransaction;

/** 取得目前生效的特休級距（以最新的生效日為準）。 */
export async function loadTiers(db: Db, asOf: string): Promise<TierSpec[]> {
  const latest = await db.annualLeaveTier.findFirst({
    where: { effectiveFrom: { lte: fromBusinessDate(asOf) } },
    orderBy: { effectiveFrom: 'desc' },
    select: { effectiveFrom: true },
  });
  if (!latest) return [];
  return db.annualLeaveTier.findMany({ where: { effectiveFrom: latest.effectiveFrom } });
}

export async function leaveTypeIdByCode(db: Db, code: string): Promise<string> {
  const type = await db.leaveType.findUnique({ where: { code } });
  if (!type)
    throw new AppError(ErrorCode.NOT_FOUND, { params: { resource: 'leave_type_' + code } });
  return type.id;
}

/**
 * 為某位使用者核給到目前為止所有應核給的特休。
 *
 * 冪等性：先查已核給的期間起日並略過，資料庫的部分唯一索引則防止併發重複。
 * 回傳本次新核給的筆數。
 */
export async function grantStatutoryAnnualLeave(
  db: Db,
  userId: string,
  asOf: string = toBusinessDate(new Date()),
): Promise<number> {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { hireDate: true, status: true },
  });
  if (!user || user.status !== 'active') return 0;

  // 特休假別或級距尚未建立（例如尚未跑 seed）時無從核給，視為沒有應核給的項目
  const [tiers, annualType, schedule] = await Promise.all([
    loadTiers(db, asOf),
    db.leaveType.findUnique({ where: { code: LeaveTypeCode.ANNUAL }, select: { id: true } }),
    getUserSchedule(db as PrismaClient, userId),
  ]);
  if (tiers.length === 0 || !annualType) return 0;
  const leaveTypeId = annualType.id;
  const daily = dailyWorkMinutes(schedule);
  const hireDate = businessDateToString(user.hireDate);

  // 先查出已核給的期間起日再插入：PostgreSQL 交易內任一語句失敗會讓整個交易
  // 中止，無法「接住唯一衝突後繼續」。唯一索引仍保留，作為併發時的最後防線。
  const existing = await db.leaveBalance.findMany({
    where: { userId, leaveTypeId, source: BalanceSource.STATUTORY },
    select: { periodStart: true },
  });
  const alreadyGranted = new Set(existing.map((b) => businessDateToString(b.periodStart)));

  let granted = 0;
  for (const grant of statutoryGrantDates(hireDate, asOf, tiers)) {
    if (grant.days <= 0 || alreadyGranted.has(grant.periodStart)) continue;
    const minutes = grant.days * daily;
    const expiresAt = defaultAnnualExpiry(grant.periodStart);

    const balance = await db.leaveBalance.create({
      data: {
        userId,
        leaveTypeId,
        periodStart: fromBusinessDate(grant.periodStart),
        periodEnd: fromBusinessDate(expiresAt),
        expiresAt: fromBusinessDate(expiresAt),
        grantedMinutes: minutes,
        source: BalanceSource.STATUTORY,
      },
    });
    await writeLedger(db, {
      balanceId: balance.id,
      userId,
      leaveTypeId,
      type: BalanceTransactionType.GRANT,
      deltaMinutes: minutes,
      reason: 'service_months:' + grant.serviceMonths,
    });
    granted += 1;
  }
  return granted;
}

/**
 * 處理到期的額度。
 *
 * 特休依系統設定遞延或失效；已遞延過的一律失效。補休一律失效。
 * 失效時記錄應折發的時數。回傳處理筆數。
 */
export async function processExpiredBalances(
  db: Db,
  asOf: string = toBusinessDate(new Date()),
): Promise<{ deferred: number; forfeited: number }> {
  const settings = await db.systemSettings.findUnique({ where: { id: 'singleton' } });
  const mode = settings?.annualLeaveExpiryMode ?? AnnualLeaveExpiryMode.DEFER;
  const annualId = await leaveTypeIdByCode(db, LeaveTypeCode.ANNUAL);

  const expired = await db.leaveBalance.findMany({
    where: { isForfeited: false, expiresAt: { lt: fromBusinessDate(asOf) } },
  });

  let deferred = 0;
  let forfeited = 0;

  for (const balance of expired) {
    const remaining = availableMinutes(balance);
    const canDefer =
      balance.leaveTypeId === annualId &&
      mode === AnnualLeaveExpiryMode.DEFER &&
      !balance.isDeferred;

    if (remaining > 0 && canDefer) {
      const newExpiry = addMonths(businessDateToString(balance.expiresAt), 12);
      await db.leaveBalance.update({
        where: { id: balance.id },
        data: {
          expiresAt: fromBusinessDate(newExpiry),
          periodEnd: fromBusinessDate(newExpiry),
          isDeferred: true,
          deferredAt: new Date(),
        },
      });
      await writeLedger(db, {
        balanceId: balance.id,
        userId: balance.userId,
        leaveTypeId: balance.leaveTypeId,
        type: BalanceTransactionType.DEFERRAL,
        deltaMinutes: 0,
        reason: 'deferred_to:' + newExpiry,
      });
      deferred += 1;
      continue;
    }

    await db.leaveBalance.update({
      where: { id: balance.id },
      data: { isForfeited: true, forfeitedAt: new Date(), forfeitedMinutes: remaining },
    });
    await writeLedger(db, {
      balanceId: balance.id,
      userId: balance.userId,
      leaveTypeId: balance.leaveTypeId,
      type: BalanceTransactionType.FORFEITURE,
      deltaMinutes: -remaining,
      reason: remaining > 0 ? 'payout_due' : 'exhausted',
    });
    forfeited += 1;
  }

  return { deferred, forfeited };
}

/** 加班核准後轉入補休額度。一張加班單最多產生一筆額度（唯一索引保證）。 */
export async function createCompOffFromOvertime(
  tx: PrismaTransaction,
  input: {
    userId: string;
    overtimeRequestId: string;
    minutes: number;
    validMonths: number;
    approvedAt: Date;
  },
): Promise<string> {
  const compOffId = await leaveTypeIdByCode(tx, LeaveTypeCode.COMP_OFF);
  const start = toBusinessDate(input.approvedAt);
  const expiresAt = addDays(addMonths(start, input.validMonths), -1);

  const balance = await tx.leaveBalance.create({
    data: {
      userId: input.userId,
      leaveTypeId: compOffId,
      periodStart: fromBusinessDate(start),
      periodEnd: fromBusinessDate(expiresAt),
      expiresAt: fromBusinessDate(expiresAt),
      grantedMinutes: input.minutes,
      source: BalanceSource.OVERTIME_CONVERSION,
      sourceOvertimeRequestId: input.overtimeRequestId,
    },
  });
  await writeLedger(tx, {
    balanceId: balance.id,
    userId: input.userId,
    leaveTypeId: compOffId,
    type: BalanceTransactionType.OVERTIME_CONVERSION,
    deltaMinutes: input.minutes,
    relatedRequestType: 'overtime',
    relatedRequestId: input.overtimeRequestId,
  });
  return balance.id;
}

/**
 * 管理者手動調整額度。
 *
 * 加給：建立一筆新的人工額度。扣減：從可用額度中依到期日順序扣除，
 * 不得使可用時數為負。兩者皆留下分類帳與稽核紀錄。
 */
export async function adjustBalance(
  prisma: PrismaClient,
  actorId: string,
  input: {
    userId: string;
    leaveTypeId: string;
    deltaMinutes: number;
    reason: string;
    expiresAt?: string;
  },
): Promise<void> {
  const { deductMinutes } = await import('./balance.service');

  await prisma.$transaction(async (tx) => {
    const today = toBusinessDate(new Date());

    if (input.deltaMinutes > 0) {
      const expiresAt = input.expiresAt ?? defaultAnnualExpiry(today);
      const balance = await tx.leaveBalance.create({
        data: {
          userId: input.userId,
          leaveTypeId: input.leaveTypeId,
          periodStart: fromBusinessDate(today),
          periodEnd: fromBusinessDate(expiresAt),
          expiresAt: fromBusinessDate(expiresAt),
          grantedMinutes: input.deltaMinutes,
          source: BalanceSource.MANUAL,
        },
      });
      await writeLedger(tx, {
        balanceId: balance.id,
        userId: input.userId,
        leaveTypeId: input.leaveTypeId,
        type: BalanceTransactionType.ADJUSTMENT,
        deltaMinutes: input.deltaMinutes,
        reason: input.reason,
        operatorId: actorId,
      });
    } else {
      try {
        await deductMinutes(tx, {
          userId: input.userId,
          leaveTypeId: input.leaveTypeId,
          minutes: -input.deltaMinutes,
          ledger: {
            type: BalanceTransactionType.ADJUSTMENT,
            reason: input.reason,
            operatorId: actorId,
          },
        });
      } catch (error) {
        if (error instanceof AppError && error.code === ErrorCode.INSUFFICIENT_BALANCE) {
          throw new AppError(ErrorCode.BALANCE_ADJUSTMENT_EXCEEDS_AVAILABLE, {
            params: error.params ?? {},
          });
        }
        throw error;
      }
    }

    await tx.auditLog.create({
      data: {
        actorId,
        action: 'balance_adjusted',
        entityType: 'leave_balance',
        entityId: input.userId,
        after: { leaveTypeId: input.leaveTypeId, deltaMinutes: input.deltaMinutes },
        reason: input.reason,
      },
    });
  });
}
