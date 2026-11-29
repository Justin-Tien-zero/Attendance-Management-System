import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeTestPrisma, getTestPrisma, resetDatabase } from './db';

/**
 * 驗證初始資料建立程序本身，包含冪等性。
 *
 * 直接執行真正的 seed 腳本（而非重寫一份邏輯），確保測到的是容器啟動時
 * 實際跑的那段程式。
 */

const prisma = getTestPrisma();
const repoRoot = resolve(process.cwd(), '../..');

function runSeed(): string {
  return execFileSync(
    process.execPath,
    [
      resolve(repoRoot, 'node_modules/tsx/dist/cli.mjs'),
      resolve(repoRoot, 'apps/api/prisma/seed.ts'),
    ],
    {
      encoding: 'utf8',
      cwd: repoRoot,
      env: {
        ...process.env,
        DATABASE_URL: process.env.TEST_DATABASE_URL,
        DEFAULT_ADMIN_EMAIL: 'seed-admin@example.com',
        DEFAULT_ADMIN_PASSWORD: 'SeedAdmin1234',
        DEFAULT_ADMIN_NAME: '種子管理員',
        DEFAULT_ADMIN_EMPLOYEE_NO: 'A0001',
      },
    },
  );
}

async function counts() {
  return {
    schedules: await prisma.workSchedule.count(),
    transitionRules: await prisma.shiftTransitionRule.count(),
    leaveTypes: await prisma.leaveType.count(),
    tiers: await prisma.annualLeaveTier.count(),
    rules: await prisma.approvalFlowRule.count(),
    settings: await prisma.systemSettings.count(),
    admins: await prisma.user.count({ where: { role: 'admin' } }),
  };
}

beforeAll(async () => {
  await resetDatabase(prisma);
  runSeed();
}, 120_000);

afterAll(async () => {
  await closeTestPrisma();
});

describe('初始資料', () => {
  it('建立五個班別，代碼齊備且唯一', async () => {
    const schedules = await prisma.workSchedule.findMany({ orderBy: { code: 'asc' } });
    expect(schedules).toHaveLength(5);
    expect(schedules.map((s) => s.code)).toEqual(['A', 'B', 'C', 'G', 'G1']);
    expect(schedules.every((s) => s.workdays.join() === '1,2,3,4,5')).toBe(true);
  });

  it('G 班為唯一有休息時段的班別，且為預設班表', async () => {
    const schedules = await prisma.workSchedule.findMany();
    const withBreak = schedules.filter((s) => s.breakEndMinute > s.breakStartMinute);
    expect(withBreak).toHaveLength(1);
    expect(withBreak[0]?.code).toBe('G');
    // 08:00-16:40，休息 12:00-12:40
    expect(withBreak[0]?.startMinute).toBe(480);
    expect(withBreak[0]?.endMinute).toBe(1000);
    const g = withBreak[0]!;
    expect(g.breakEndMinute - g.breakStartMinute).toBe(40);

    const defaults = schedules.filter((s) => s.isDefault);
    expect(defaults).toHaveLength(1);
    expect(defaults[0]?.code).toBe('G');
  });

  it('C 班為跨日班，下班時間早於上班時間', async () => {
    const c = await prisma.workSchedule.findUnique({ where: { code: 'C' } });
    expect(c?.startMinute).toBe(1320);
    expect(c?.endMinute).toBe(360);
    expect(c!.endMinute).toBeLessThan(c!.startMinute);
  });

  it('建立 C→A、C→G、C→G1 三組換班銜接禁止組合', async () => {
    const rules = await prisma.shiftTransitionRule.findMany({
      include: { fromSchedule: true, toSchedule: true },
    });
    expect(rules.map((r) => `${r.fromSchedule.code}->${r.toSchedule.code}`).sort()).toEqual([
      'C->A',
      'C->G',
      'C->G1',
    ]);
  });

  it('建立九種內建假別，且皆標記為系統假別', async () => {
    const types = await prisma.leaveType.findMany({ orderBy: { code: 'asc' } });
    expect(types).toHaveLength(9);
    expect(types.every((t) => t.isSystem)).toBe(true);
    expect(types.map((t) => t.code)).toContain('annual');
    expect(types.map((t) => t.code)).toContain('comp_off');
  });

  it('只有特休與補休會扣抵額度', async () => {
    const deducting = await prisma.leaveType.findMany({ where: { deductsBalance: true } });
    expect(deducting.map((t) => t.code).sort()).toEqual(['annual', 'comp_off']);
  });

  it('建立勞基法的六組特休年資級距', async () => {
    const tiers = await prisma.annualLeaveTier.findMany({ orderBy: { minServiceMonths: 'asc' } });
    expect(tiers).toHaveLength(6);
    expect(tiers.map((t) => [t.minServiceMonths, t.grantedDays])).toEqual([
      [6, 3],
      [12, 7],
      [24, 10],
      [36, 14],
      [60, 15],
      [120, 16],
    ]);
    // 最後一級每滿一年加給一日，上限三十日
    expect(tiers[5]?.maxServiceMonths).toBeNull();
    expect(tiers[5]?.incrementDaysPerYear).toBe(1);
    expect(tiers[5]?.maxDays).toBe(30);
  });

  it('每種單據類型各建立一條預設簽核規則，以及特休分級規則', async () => {
    const defaults = await prisma.approvalFlowRule.findMany({ where: { isDefault: true } });
    // 少了任何一種類型的預設規則，該類型的單據送出時會因找不到規則而失敗
    expect(defaults.map((r) => r.requestType).sort()).toEqual([
      'leave',
      'missing_punch',
      'overtime',
    ]);
    expect(defaults.every((r) => r.requiredSteps === 1)).toBe(true);

    const tiered = await prisma.approvalFlowRule.findFirstOrThrow({ where: { isDefault: false } });
    expect(tiered.requiredSteps).toBe(2);
    expect(tiered.minMinutes).toBe(1441);
  });

  it('建立單列系統設定，含勞基法常見的加班上限預設值', async () => {
    const settings = await prisma.systemSettings.findUniqueOrThrow({ where: { id: 'singleton' } });
    expect(settings.annualLeaveExpiryMode).toBe('defer');
    expect(settings.overtimeMonthlyLimitMinutes).toBe(2760);
    expect(settings.compOffValidMonths).toBe(6);
    // 補卡規則的預設值：7 天內、每月 3 次、時刻自行輸入
    expect(settings.missingPunchDeadlineDays).toBe(7);
    expect(settings.missingPunchMonthlyLimit).toBe(3);
    expect(settings.missingPunchTimeSource).toBe('manual');
  });

  it('建立可立即登入的管理者帳號，且密碼經過雜湊', async () => {
    const admin = await prisma.user.findUniqueOrThrow({
      where: { email: 'seed-admin@example.com' },
    });
    expect(admin.role).toBe('admin');
    expect(admin.status).toBe('active');
    expect(admin.mustChangePassword).toBe(false);
    expect(admin.passwordHash).not.toBe('SeedAdmin1234');
    expect(admin.passwordHash.startsWith('$2')).toBe(true);
  });

  it('重複執行不產生重複資料', async () => {
    const before = await counts();
    runSeed();
    runSeed();
    const after = await counts();
    expect(after).toEqual(before);
  }, 120_000);

  it('重複執行不覆寫管理者已變更的密碼', async () => {
    await prisma.user.update({
      where: { email: 'seed-admin@example.com' },
      data: { passwordHash: 'changed-by-user' },
    });

    runSeed();

    const admin = await prisma.user.findUniqueOrThrow({
      where: { email: 'seed-admin@example.com' },
    });
    expect(admin.passwordHash).toBe('changed-by-user');
  }, 120_000);
});
