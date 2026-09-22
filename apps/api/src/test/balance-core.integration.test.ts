import { ErrorCode } from '@ams/shared';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { type AppError } from '../lib/app-error';
import {
  deductMinutes,
  getBalanceSummary,
  minutesToDays,
  refundDeductions,
  totalAvailableMinutes,
} from '../modules/balance/balance.service';
import { closeTestPrisma, getTestPrisma, resetDatabase } from './db';
import { createUser, createWorkSchedule } from './factories';

const prisma = getTestPrisma();
const REQ = '11111111-1111-4111-8111-111111111111';

async function setup() {
  const schedule = await createWorkSchedule(prisma, { isDefault: true });
  const user = await createUser(prisma, { workScheduleId: schedule.id });
  const annual = await prisma.leaveType.create({ data: { code: 'annual', isSystem: true } });
  return { user, annual };
}

let periodSeq = 0;
/** 每筆額度使用不同的期間起日，避免撞到法定核給的唯一索引。 */
async function grant(
  userId: string,
  leaveTypeId: string,
  minutes: number,
  expiresAt: string,
  extra: Record<string, unknown> = {},
) {
  periodSeq += 1;
  return prisma.leaveBalance.create({
    data: {
      userId,
      leaveTypeId,
      periodStart: new Date(Date.UTC(2025, 0, periodSeq)),
      periodEnd: new Date(expiresAt + 'T00:00:00Z'),
      expiresAt: new Date(expiresAt + 'T00:00:00Z'),
      grantedMinutes: minutes,
      source: 'statutory',
      ...extra,
    },
  });
}

/** 分類帳加總必須等於額度列的已使用時數（對帳不變量）。 */
async function assertLedgerConsistent(balanceId: string) {
  const balance = await prisma.leaveBalance.findUniqueOrThrow({ where: { id: balanceId } });
  const entries = await prisma.leaveBalanceTransaction.findMany({ where: { balanceId } });
  const usage = entries
    .filter((e) => ['deduction', 'refund', 'adjustment'].includes(e.type) && e.deltaMinutes < 0)
    .reduce((s, e) => s + e.deltaMinutes, 0);
  const refunds = entries
    .filter((e) => e.type === 'refund')
    .reduce((s, e) => s + e.deltaMinutes, 0);
  expect(balance.usedMinutes).toBe(-usage - refunds);
}

beforeEach(async () => {
  await resetDatabase(prisma);
});

afterAll(async () => {
  await closeTestPrisma();
});

describe('額度讀取', () => {
  it('單日 8 小時班制下 3360 分鐘換算為 7 天', () => {
    expect(minutesToDays(3360, 480)).toBe(7);
    expect(minutesToDays(240, 480)).toBe(0.5);
  });

  it('摘要依假別彙總並換算天數', async () => {
    const { user, annual } = await setup();
    await grant(user.id, annual.id, 3360, '2026-12-31');

    const summary = await getBalanceSummary(prisma, user.id, new Date('2026-06-01T00:00:00Z'));
    expect(summary).toHaveLength(1);
    expect(summary[0]?.availableMinutes).toBe(3360);
    expect(summary[0]?.availableDays).toBe(7);
    expect(summary[0]?.nextExpiryAt).toBe('2026-12-31');
  });

  it('已失效的額度不計入可用時數', async () => {
    const { user, annual } = await setup();
    await grant(user.id, annual.id, 480, '2026-12-31', {
      isForfeited: true,
      forfeitedMinutes: 480,
    });
    await grant(user.id, annual.id, 240, '2026-12-31');

    expect(await totalAvailableMinutes(prisma, user.id, annual.id, new Date('2026-06-01'))).toBe(
      240,
    );
  });
});

describe('扣抵順序', () => {
  it('依到期日由近至遠扣抵，可跨兩筆額度', async () => {
    const { user, annual } = await setup();
    const near = await grant(user.id, annual.id, 480, '2026-06-30');
    const far = await grant(user.id, annual.id, 1440, '2026-12-31');

    await prisma.$transaction((tx) =>
      deductMinutes(tx, {
        userId: user.id,
        leaveTypeId: annual.id,
        minutes: 960,
        relatedRequestType: 'leave',
        relatedRequestId: REQ,
        asOf: new Date('2026-03-01T00:00:00Z'),
      }),
    );

    const nearAfter = await prisma.leaveBalance.findUniqueOrThrow({ where: { id: near.id } });
    const farAfter = await prisma.leaveBalance.findUniqueOrThrow({ where: { id: far.id } });
    expect(nearAfter.usedMinutes).toBe(480);
    expect(farAfter.usedMinutes).toBe(480);
    await assertLedgerConsistent(near.id);
    await assertLedgerConsistent(far.id);
  });

  it('略過已失效的額度', async () => {
    const { user, annual } = await setup();
    const dead = await grant(user.id, annual.id, 480, '2026-06-30', { isForfeited: true });
    const alive = await grant(user.id, annual.id, 480, '2026-12-31');

    await prisma.$transaction((tx) =>
      deductMinutes(tx, {
        userId: user.id,
        leaveTypeId: annual.id,
        minutes: 240,
        relatedRequestType: 'leave',
        relatedRequestId: REQ,
        asOf: new Date('2026-03-01'),
      }),
    );

    expect(
      (await prisma.leaveBalance.findUniqueOrThrow({ where: { id: dead.id } })).usedMinutes,
    ).toBe(0);
    expect(
      (await prisma.leaveBalance.findUniqueOrThrow({ where: { id: alive.id } })).usedMinutes,
    ).toBe(240);
  });

  it('可用時數不足時整筆拒絕且不部分扣抵', async () => {
    const { user, annual } = await setup();
    const b = await grant(user.id, annual.id, 480, '2026-12-31');

    await expect(
      prisma.$transaction((tx) =>
        deductMinutes(tx, {
          userId: user.id,
          leaveTypeId: annual.id,
          minutes: 960,
          relatedRequestType: 'leave',
          relatedRequestId: REQ,
          asOf: new Date('2026-03-01'),
        }),
      ),
    ).rejects.toMatchObject({ code: ErrorCode.INSUFFICIENT_BALANCE });

    expect((await prisma.leaveBalance.findUniqueOrThrow({ where: { id: b.id } })).usedMinutes).toBe(
      0,
    );
    expect(await prisma.leaveBalanceTransaction.count()).toBe(0);
  });

  it('不足時的錯誤附上可用與申請時數', async () => {
    const { user, annual } = await setup();
    await grant(user.id, annual.id, 480, '2026-12-31');
    try {
      await prisma.$transaction((tx) =>
        deductMinutes(tx, {
          userId: user.id,
          leaveTypeId: annual.id,
          minutes: 600,
          relatedRequestType: 'leave',
          relatedRequestId: REQ,
          asOf: new Date('2026-03-01'),
        }),
      );
      expect.unreachable();
    } catch (error) {
      expect((error as AppError).params).toEqual({ availableMinutes: 480, requestedMinutes: 600 });
    }
  });

  it('回補依分類帳還原到當初扣抵的各筆額度', async () => {
    const { user, annual } = await setup();
    const near = await grant(user.id, annual.id, 480, '2026-06-30');
    const far = await grant(user.id, annual.id, 1440, '2026-12-31');
    await prisma.$transaction((tx) =>
      deductMinutes(tx, {
        userId: user.id,
        leaveTypeId: annual.id,
        minutes: 720,
        relatedRequestType: 'leave',
        relatedRequestId: REQ,
        asOf: new Date('2026-03-01'),
      }),
    );

    const refunded = await prisma.$transaction((tx) => refundDeductions(tx, 'leave', REQ));

    expect(refunded).toBe(720);
    expect(
      (await prisma.leaveBalance.findUniqueOrThrow({ where: { id: near.id } })).usedMinutes,
    ).toBe(0);
    expect(
      (await prisma.leaveBalance.findUniqueOrThrow({ where: { id: far.id } })).usedMinutes,
    ).toBe(0);
    await assertLedgerConsistent(near.id);
    await assertLedgerConsistent(far.id);
  });
});
