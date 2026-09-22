import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createCompOffFromOvertime,
  grantStatutoryAnnualLeave,
  processExpiredBalances,
} from '../modules/balance/grant.service';
import { runBalanceMaintenance } from '../modules/balance/maintenance.job';
import { closeTestPrisma, getTestPrisma, resetDatabase } from './db';
import { createUser, createWorkSchedule } from './factories';

const prisma = getTestPrisma();

/** 建立級距、假別與班表，與 seed 相同。 */
async function seedRules() {
  const eff = new Date('2017-01-01T00:00:00Z');
  const tiers = [
    [6, 12, 3],
    [12, 24, 7],
    [24, 36, 10],
    [36, 60, 14],
    [60, 120, 15],
  ] as const;
  for (const [min, max, days] of tiers) {
    await prisma.annualLeaveTier.create({
      data: { effectiveFrom: eff, minServiceMonths: min, maxServiceMonths: max, grantedDays: days },
    });
  }
  await prisma.annualLeaveTier.create({
    data: {
      effectiveFrom: eff,
      minServiceMonths: 120,
      maxServiceMonths: null,
      grantedDays: 16,
      incrementDaysPerYear: 1,
      maxDays: 30,
    },
  });
  const annual = await prisma.leaveType.create({ data: { code: 'annual', isSystem: true } });
  const compOff = await prisma.leaveType.create({ data: { code: 'comp_off', isSystem: true } });
  await prisma.systemSettings.create({ data: { id: 'singleton' } });
  const schedule = await createWorkSchedule(prisma, { isDefault: true });
  return { annual, compOff, schedule };
}

beforeEach(async () => {
  await resetDatabase(prisma);
});

afterAll(async () => {
  await closeTestPrisma();
});

describe('特休自動核給', () => {
  it('到職滿六個月核給 3 日（依班表換算為 1440 分）', async () => {
    const { schedule } = await seedRules();
    const user = await createUser(prisma, {
      workScheduleId: schedule.id,
      hireDate: new Date('2025-09-01'),
    });

    const granted = await grantStatutoryAnnualLeave(prisma, user.id, '2026-03-01');

    expect(granted).toBe(1);
    const balance = await prisma.leaveBalance.findFirstOrThrow({ where: { userId: user.id } });
    expect(balance.grantedMinutes).toBe(1440);
    expect(balance.periodStart.toISOString().slice(0, 10)).toBe('2026-03-01');
    expect(balance.expiresAt.toISOString().slice(0, 10)).toBe('2027-02-28');
    expect(balance.source).toBe('statutory');

    const ledger = await prisma.leaveBalanceTransaction.findFirstOrThrow({
      where: { balanceId: balance.id },
    });
    expect(ledger.type).toBe('grant');
    expect(ledger.deltaMinutes).toBe(1440);
  });

  it('到職滿三年一次補齊四次核給', async () => {
    const { schedule } = await seedRules();
    const user = await createUser(prisma, {
      workScheduleId: schedule.id,
      hireDate: new Date('2023-01-01'),
    });

    const granted = await grantStatutoryAnnualLeave(prisma, user.id, '2026-01-15');
    expect(granted).toBe(4);

    const balances = await prisma.leaveBalance.findMany({
      where: { userId: user.id },
      orderBy: { periodStart: 'asc' },
    });
    expect(balances.map((b) => b.grantedMinutes / 480)).toEqual([3, 7, 10, 14]);
  });

  it('同一週年度重複執行不產生重複額度', async () => {
    const { schedule } = await seedRules();
    const user = await createUser(prisma, {
      workScheduleId: schedule.id,
      hireDate: new Date('2025-01-01'),
    });

    expect(await grantStatutoryAnnualLeave(prisma, user.id, '2026-02-01')).toBe(2);
    expect(await grantStatutoryAnnualLeave(prisma, user.id, '2026-02-01')).toBe(0);
    expect(await grantStatutoryAnnualLeave(prisma, user.id, '2026-02-01')).toBe(0);

    expect(await prisma.leaveBalance.count({ where: { userId: user.id } })).toBe(2);
    expect(await prisma.leaveBalanceTransaction.count({ where: { userId: user.id } })).toBe(2);
  });

  it('未滿六個月不核給', async () => {
    const { schedule } = await seedRules();
    const user = await createUser(prisma, {
      workScheduleId: schedule.id,
      hireDate: new Date('2026-01-01'),
    });
    expect(await grantStatutoryAnnualLeave(prisma, user.id, '2026-06-30')).toBe(0);
  });

  it('非在職者不核給', async () => {
    const { schedule } = await seedRules();
    const user = await createUser(prisma, {
      workScheduleId: schedule.id,
      hireDate: new Date('2020-01-01'),
      status: 'resigned',
    });
    expect(await grantStatutoryAnnualLeave(prisma, user.id, '2026-01-01')).toBe(0);
  });
});

async function makeBalance(
  userId: string,
  leaveTypeId: string,
  minutes: number,
  used: number,
  expiresAt: string,
  extra: Record<string, unknown> = {},
) {
  return prisma.leaveBalance.create({
    data: {
      userId,
      leaveTypeId,
      periodStart: new Date('2025-01-01T00:00:00Z'),
      periodEnd: new Date(expiresAt + 'T00:00:00Z'),
      expiresAt: new Date(expiresAt + 'T00:00:00Z'),
      grantedMinutes: minutes,
      usedMinutes: used,
      source: 'manual',
      ...extra,
    },
  });
}

describe('額度到期處理', () => {
  it('遞延模式：到期且尚有餘額的特休延後一年並標記已遞延', async () => {
    const { annual, schedule } = await seedRules();
    const user = await createUser(prisma, { workScheduleId: schedule.id });
    const b = await makeBalance(user.id, annual.id, 480, 100, '2026-02-28');

    const result = await processExpiredBalances(prisma, '2026-03-01');

    expect(result).toEqual({ deferred: 1, forfeited: 0 });
    const after = await prisma.leaveBalance.findUniqueOrThrow({ where: { id: b.id } });
    expect(after.isDeferred).toBe(true);
    expect(after.expiresAt.toISOString().slice(0, 10)).toBe('2027-02-28');
    expect(after.isForfeited).toBe(false);
  });

  it('已遞延過的特休到期時不再遞延，一律失效並記錄應折發時數', async () => {
    const { annual, schedule } = await seedRules();
    const user = await createUser(prisma, { workScheduleId: schedule.id });
    const b = await makeBalance(user.id, annual.id, 480, 100, '2026-02-28', { isDeferred: true });

    const result = await processExpiredBalances(prisma, '2026-03-01');

    expect(result).toEqual({ deferred: 0, forfeited: 1 });
    const after = await prisma.leaveBalance.findUniqueOrThrow({ where: { id: b.id } });
    expect(after.isForfeited).toBe(true);
    expect(after.forfeitedMinutes).toBe(380);
    const ledger = await prisma.leaveBalanceTransaction.findFirstOrThrow({
      where: { balanceId: b.id },
    });
    expect(ledger.type).toBe('forfeiture');
    expect(ledger.deltaMinutes).toBe(-380);
  });

  it('失效模式：特休到期直接失效', async () => {
    const { annual, schedule } = await seedRules();
    await prisma.systemSettings.update({
      where: { id: 'singleton' },
      data: { annualLeaveExpiryMode: 'forfeit' },
    });
    const user = await createUser(prisma, { workScheduleId: schedule.id });
    const b = await makeBalance(user.id, annual.id, 480, 0, '2026-02-28');

    const result = await processExpiredBalances(prisma, '2026-03-01');
    expect(result).toEqual({ deferred: 0, forfeited: 1 });
    expect(
      (await prisma.leaveBalance.findUniqueOrThrow({ where: { id: b.id } })).forfeitedMinutes,
    ).toBe(480);
  });

  it('補休到期一律失效，不遞延', async () => {
    const { compOff, schedule } = await seedRules();
    const user = await createUser(prisma, { workScheduleId: schedule.id });
    const b = await makeBalance(user.id, compOff.id, 240, 60, '2026-02-28');

    const result = await processExpiredBalances(prisma, '2026-03-01');
    expect(result).toEqual({ deferred: 0, forfeited: 1 });
    expect(
      (await prisma.leaveBalance.findUniqueOrThrow({ where: { id: b.id } })).forfeitedMinutes,
    ).toBe(180);
  });

  it('尚未到期的額度不受影響', async () => {
    const { annual, schedule } = await seedRules();
    const user = await createUser(prisma, { workScheduleId: schedule.id });
    await makeBalance(user.id, annual.id, 480, 0, '2026-12-31');

    expect(await processExpiredBalances(prisma, '2026-03-01')).toEqual({
      deferred: 0,
      forfeited: 0,
    });
  });

  it('已失效的額度不重複處理', async () => {
    const { annual, schedule } = await seedRules();
    const user = await createUser(prisma, { workScheduleId: schedule.id });
    await makeBalance(user.id, annual.id, 480, 0, '2026-02-28', {
      isForfeited: true,
      forfeitedMinutes: 480,
    });

    expect(await processExpiredBalances(prisma, '2026-03-01')).toEqual({
      deferred: 0,
      forfeited: 0,
    });
  });
});

describe('加班轉補休', () => {
  it('建立補休額度並指向來源加班單，到期日依設定月數', async () => {
    const { compOff, schedule } = await seedRules();
    const user = await createUser(prisma, { workScheduleId: schedule.id });
    const overtime = await prisma.overtimeRequest.create({
      data: {
        userId: user.id,
        workDate: new Date('2026-03-02'),
        startAt: new Date('2026-03-02T10:30:00Z'),
        endAt: new Date('2026-03-02T13:30:00Z'),
        requestedMinutes: 180,
        approvedMinutes: 180,
        compensationType: 'comp_off',
        reason: 'x',
        status: 'approved',
      },
    });

    const balanceId = await prisma.$transaction((tx) =>
      createCompOffFromOvertime(tx, {
        userId: user.id,
        overtimeRequestId: overtime.id,
        minutes: 180,
        validMonths: 6,
        approvedAt: new Date('2026-03-05T02:00:00Z'),
      }),
    );

    const balance = await prisma.leaveBalance.findUniqueOrThrow({ where: { id: balanceId } });
    expect(balance.leaveTypeId).toBe(compOff.id);
    expect(balance.grantedMinutes).toBe(180);
    expect(balance.source).toBe('overtime_conversion');
    expect(balance.sourceOvertimeRequestId).toBe(overtime.id);
    expect(balance.expiresAt.toISOString().slice(0, 10)).toBe('2026-09-04');
  });
});

describe('額度維護作業', () => {
  it('一次處理核給與到期，並回報筆數', async () => {
    const { annual, schedule } = await seedRules();
    const a = await createUser(prisma, {
      workScheduleId: schedule.id,
      hireDate: new Date('2025-01-01'),
    });
    await makeBalance(a.id, annual.id, 480, 480, '2026-01-31');

    const result = await runBalanceMaintenance(prisma, '2026-02-01');

    expect(result.ran).toBe(true);
    expect(result.usersProcessed).toBe(1);
    expect(result.granted).toBe(2);
    expect(result.forfeited).toBe(1);
  });

  it('並行執行時只有一次生效', async () => {
    const { schedule } = await seedRules();
    await createUser(prisma, { workScheduleId: schedule.id, hireDate: new Date('2025-01-01') });

    const results = await Promise.all([
      runBalanceMaintenance(prisma, '2026-02-01'),
      runBalanceMaintenance(prisma, '2026-02-01'),
      runBalanceMaintenance(prisma, '2026-02-01'),
    ]);

    expect(results.filter((r) => r.ran)).toHaveLength(1);
    expect(await prisma.leaveBalance.count()).toBe(2);
  });

  it('重複執行不產生重複結果', async () => {
    const { schedule } = await seedRules();
    await createUser(prisma, { workScheduleId: schedule.id, hireDate: new Date('2025-01-01') });

    await runBalanceMaintenance(prisma, '2026-02-01');
    const second = await runBalanceMaintenance(prisma, '2026-02-01');

    expect(second.ran).toBe(true);
    expect(second.granted).toBe(0);
    expect(await prisma.leaveBalance.count()).toBe(2);
  });
});
