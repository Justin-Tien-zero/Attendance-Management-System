import { BalanceTransactionType, ErrorCode, type LeaveBalanceSummary } from '@ams/shared';
import type { LeaveBalance, PrismaClient } from '@prisma/client';
import { AppError } from '../../lib/app-error';
import { businessDateToString, fromBusinessDate, toBusinessDate } from '../../lib/datetime';
import type { PrismaTransaction } from '../../lib/prisma';
import { getUserSchedule } from '../calendar/calendar.service';
import { dailyWorkMinutes } from '../calendar/workday';

type Db = PrismaClient | PrismaTransaction;

/**
 * 額度服務。
 *
 * 所有額度異動一律經由此模組：其他模組禁止直接寫 leave_balances。
 * 每次異動同時更新額度列與寫入分類帳，兩者的一致性由對帳測試驗證。
 */

/** 可用時數。已失效的額度一律視為 0。 */
export function availableMinutes(
  balance: Pick<LeaveBalance, 'grantedMinutes' | 'usedMinutes' | 'isForfeited'>,
): number {
  if (balance.isForfeited) return 0;
  return Math.max(0, balance.grantedMinutes - balance.usedMinutes);
}

/** 分鐘換算為天數，依該使用者班表的單日應出勤分鐘數。 */
export function minutesToDays(minutes: number, dailyMinutes: number): number {
  if (dailyMinutes <= 0) return 0;
  return Math.round((minutes / dailyMinutes) * 100) / 100;
}

export interface LedgerEntry {
  balanceId: string;
  userId: string;
  leaveTypeId: string;
  type: BalanceTransactionType;
  deltaMinutes: number;
  reason?: string | null;
  operatorId?: string | null;
  relatedRequestType?: string | null;
  relatedRequestId?: string | null;
  occurredAt?: Date;
}

/** 寫入一筆分類帳。只增不改。 */
export async function writeLedger(db: Db, entry: LedgerEntry): Promise<void> {
  await db.leaveBalanceTransaction.create({
    data: {
      balanceId: entry.balanceId,
      userId: entry.userId,
      leaveTypeId: entry.leaveTypeId,
      type: entry.type,
      deltaMinutes: entry.deltaMinutes,
      reason: entry.reason ?? null,
      operatorId: entry.operatorId ?? null,
      relatedRequestType: entry.relatedRequestType ?? null,
      relatedRequestId: entry.relatedRequestId ?? null,
      ...(entry.occurredAt ? { occurredAt: entry.occurredAt } : {}),
    },
  });
}

/** 有效（未失效且已生效）的額度，依到期日由近至遠排序。 */
async function activeBalancesForUpdate(
  tx: PrismaTransaction,
  userId: string,
  leaveTypeId: string,
  asOf: Date,
): Promise<LeaveBalance[]> {
  // FOR UPDATE 對涉及的額度列加行鎖：兩張假單同時扣抵同一筆額度時，
  // 後者會等前者提交後才讀到最新的已使用時數，避免超領
  const today = fromBusinessDate(toBusinessDate(asOf));
  return tx.$queryRaw<LeaveBalance[]>`
    SELECT id, user_id AS "userId", leave_type_id AS "leaveTypeId",
           period_start AS "periodStart", period_end AS "periodEnd", expires_at AS "expiresAt",
           granted_minutes AS "grantedMinutes", used_minutes AS "usedMinutes", source,
           is_deferred AS "isDeferred", deferred_at AS "deferredAt",
           is_forfeited AS "isForfeited", forfeited_at AS "forfeitedAt",
           forfeited_minutes AS "forfeitedMinutes",
           source_overtime_request_id AS "sourceOvertimeRequestId",
           created_at AS "createdAt", updated_at AS "updatedAt"
    FROM leave_balances
    WHERE user_id = ${userId}::uuid
      AND leave_type_id = ${leaveTypeId}::uuid
      AND is_forfeited = false
      AND period_start <= ${today}::date
      AND expires_at >= ${today}::date
    ORDER BY expires_at ASC, created_at ASC
    FOR UPDATE
  `;
}

/** 某假別目前的可用總時數（不加鎖，供檢核與顯示）。 */
export async function totalAvailableMinutes(
  db: Db,
  userId: string,
  leaveTypeId: string,
  asOf: Date = new Date(),
): Promise<number> {
  const today = fromBusinessDate(toBusinessDate(asOf));
  const balances = await db.leaveBalance.findMany({
    where: {
      userId,
      leaveTypeId,
      isForfeited: false,
      periodStart: { lte: today },
      expiresAt: { gte: today },
    },
  });
  return balances.reduce((sum, b) => sum + availableMinutes(b), 0);
}

/**
 * 扣抵額度。
 *
 * 依到期日由近至遠逐筆扣抵，單張假單可跨多筆額度；不足時整筆拒絕。
 * 必須在交易內呼叫：行鎖只在交易存續期間有效。
 */
export async function deductMinutes(
  tx: PrismaTransaction,
  input: {
    userId: string;
    leaveTypeId: string;
    minutes: number;
    relatedRequestType?: string | null;
    relatedRequestId?: string | null;
    asOf?: Date;
    /** 分類帳的型別與備註。預設為請假扣抵；人工扣減時改為調整並附原因 */
    ledger?: { type: BalanceTransactionType; reason?: string; operatorId?: string };
  },
): Promise<void> {
  const asOf = input.asOf ?? new Date();
  const balances = await activeBalancesForUpdate(tx, input.userId, input.leaveTypeId, asOf);

  const total = balances.reduce((sum, b) => sum + availableMinutes(b), 0);
  if (total < input.minutes) {
    throw new AppError(ErrorCode.INSUFFICIENT_BALANCE, {
      params: { availableMinutes: total, requestedMinutes: input.minutes },
    });
  }

  let remaining = input.minutes;
  for (const balance of balances) {
    if (remaining <= 0) break;
    const take = Math.min(availableMinutes(balance), remaining);
    if (take <= 0) continue;

    await tx.leaveBalance.update({
      where: { id: balance.id },
      data: { usedMinutes: { increment: take } },
    });
    await writeLedger(tx, {
      balanceId: balance.id,
      userId: input.userId,
      leaveTypeId: input.leaveTypeId,
      type: input.ledger?.type ?? BalanceTransactionType.DEDUCTION,
      deltaMinutes: -take,
      reason: input.ledger?.reason ?? null,
      operatorId: input.ledger?.operatorId ?? null,
      relatedRequestType: input.relatedRequestType ?? null,
      relatedRequestId: input.relatedRequestId ?? null,
    });
    remaining -= take;
  }
}

/**
 * 回補某張單據扣抵過的額度。
 *
 * 以分類帳中該單據的扣抵紀錄為準逐筆回補，確保回補到當初扣的那幾筆額度。
 */
export async function refundDeductions(
  tx: PrismaTransaction,
  relatedRequestType: string,
  relatedRequestId: string,
): Promise<number> {
  const deductions = await tx.leaveBalanceTransaction.findMany({
    where: { relatedRequestType, relatedRequestId, type: BalanceTransactionType.DEDUCTION },
  });

  let refunded = 0;
  for (const d of deductions) {
    const amount = -d.deltaMinutes;
    await tx.leaveBalance.update({
      where: { id: d.balanceId },
      data: { usedMinutes: { decrement: amount } },
    });
    await writeLedger(tx, {
      balanceId: d.balanceId,
      userId: d.userId,
      leaveTypeId: d.leaveTypeId,
      type: BalanceTransactionType.REFUND,
      deltaMinutes: amount,
      relatedRequestType,
      relatedRequestId,
    });
    refunded += amount;
  }
  return refunded;
}

/** 依假別彙總的額度摘要，供個人頁面顯示。 */
export async function getBalanceSummary(
  db: Db,
  userId: string,
  asOf: Date = new Date(),
): Promise<LeaveBalanceSummary[]> {
  const today = fromBusinessDate(toBusinessDate(asOf));
  const [schedule, balances] = await Promise.all([
    getUserSchedule(db as PrismaClient, userId),
    db.leaveBalance.findMany({
      where: { userId, isForfeited: false, expiresAt: { gte: today } },
      include: { leaveType: { select: { code: true } } },
      orderBy: { expiresAt: 'asc' },
    }),
  ]);
  const daily = dailyWorkMinutes(schedule);

  const byType = new Map<string, LeaveBalanceSummary>();
  for (const b of balances) {
    const entry = byType.get(b.leaveTypeId) ?? {
      leaveTypeId: b.leaveTypeId,
      leaveTypeCode: b.leaveType.code,
      grantedMinutes: 0,
      usedMinutes: 0,
      availableMinutes: 0,
      availableDays: 0,
      nextExpiryAt: null,
      nextExpiryMinutes: null,
    };
    entry.grantedMinutes += b.grantedMinutes;
    entry.usedMinutes += b.usedMinutes;
    const avail = availableMinutes(b);
    entry.availableMinutes += avail;
    if (avail > 0 && entry.nextExpiryAt === null) {
      entry.nextExpiryAt = businessDateToString(b.expiresAt);
      entry.nextExpiryMinutes = avail;
    }
    byType.set(b.leaveTypeId, entry);
  }

  for (const entry of byType.values()) {
    entry.availableDays = minutesToDays(entry.availableMinutes, daily);
  }
  return [...byType.values()];
}
