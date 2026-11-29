import { ALL_LEAVE_UNITS, ALL_REQUEST_TYPES, LeaveUnit, RequestType } from '@ams/shared';
import { PrismaClient } from '@prisma/client';
import { loadEnv } from '../src/config/env';
import { hashPassword } from '../src/lib/password';

/**
 * 初始資料。
 *
 * 每次容器啟動都會執行，因此必須具備冪等性：一律使用 upsert，
 * 重複執行不得產生重複資料，也不得覆寫使用者後來調整過的設定。
 */

const prisma = new PrismaClient();

/** 系統內建假別。顯示名稱不存資料庫，由前端依 code 查語系字典。 */
const SYSTEM_LEAVE_TYPES = [
  // 特休與補休是唯二有額度的假別，其餘不扣抵額度
  {
    code: 'annual',
    deductsBalance: true,
    requiresAttachment: false,
    minimumUnitMinutes: 60,
    requiredDaysInAdvance: 0,
    minimumLeaveMinutes: 60,
    allowedUnits: [...ALL_LEAVE_UNITS],
  },
  {
    code: 'comp_off',
    deductsBalance: true,
    requiresAttachment: false,
    minimumUnitMinutes: 60,
    requiredDaysInAdvance: 0,
    minimumLeaveMinutes: 60,
    allowedUnits: [...ALL_LEAVE_UNITS],
  },
  {
    code: 'personal',
    deductsBalance: false,
    requiresAttachment: false,
    minimumUnitMinutes: 60,
    requiredDaysInAdvance: 0,
    minimumLeaveMinutes: 60,
    allowedUnits: [...ALL_LEAVE_UNITS],
  },
  {
    code: 'sick',
    deductsBalance: false,
    requiresAttachment: true,
    minimumUnitMinutes: 60,
    requiredDaysInAdvance: 0,
    minimumLeaveMinutes: 60,
    allowedUnits: [...ALL_LEAVE_UNITS],
  },
  {
    code: 'marriage',
    deductsBalance: false,
    requiresAttachment: true,
    minimumUnitMinutes: 480,
    requiredDaysInAdvance: 7,
    minimumLeaveMinutes: 480,
    allowedUnits: [LeaveUnit.FULL_DAY],
  },
  {
    code: 'bereavement',
    deductsBalance: false,
    requiresAttachment: true,
    minimumUnitMinutes: 480,
    requiredDaysInAdvance: 0,
    minimumLeaveMinutes: 480,
    allowedUnits: [LeaveUnit.FULL_DAY],
  },
  {
    code: 'maternity',
    deductsBalance: false,
    requiresAttachment: true,
    minimumUnitMinutes: 480,
    requiredDaysInAdvance: 14,
    minimumLeaveMinutes: 480,
    allowedUnits: [LeaveUnit.FULL_DAY],
  },
  {
    code: 'paternity',
    deductsBalance: false,
    requiresAttachment: true,
    minimumUnitMinutes: 480,
    requiredDaysInAdvance: 7,
    minimumLeaveMinutes: 480,
    allowedUnits: [LeaveUnit.FULL_DAY],
  },
  {
    code: 'official',
    deductsBalance: false,
    requiresAttachment: false,
    minimumUnitMinutes: 60,
    requiredDaysInAdvance: 0,
    minimumLeaveMinutes: 60,
    allowedUnits: [...ALL_LEAVE_UNITS],
  },
] as const;

/**
 * 特休年資級距（勞動基準法第 38 條）。
 *
 * 以資料表儲存而非寫死於程式碼：修法時新增一組 effectiveFrom 即可，
 * 舊資料的核給結果仍可被還原解釋。
 */
const EFFECTIVE_FROM = new Date('2017-01-01T00:00:00Z');
const ANNUAL_LEAVE_TIERS = [
  { minServiceMonths: 6, maxServiceMonths: 12, grantedDays: 3 },
  { minServiceMonths: 12, maxServiceMonths: 24, grantedDays: 7 },
  { minServiceMonths: 24, maxServiceMonths: 36, grantedDays: 10 },
  { minServiceMonths: 36, maxServiceMonths: 60, grantedDays: 14 },
  { minServiceMonths: 60, maxServiceMonths: 120, grantedDays: 15 },
  // 滿十年起每滿一年加給一日，最多三十日
  {
    minServiceMonths: 120,
    maxServiceMonths: null,
    grantedDays: 16,
    incrementDaysPerYear: 1,
    maxDays: 30,
  },
] as const;

/**
 * 五個班別。以代碼為鍵，報表與儀表板依代碼分組，名稱僅供介面顯示。
 *
 * G 班是唯一有休息時段的班別（12:00-12:40 共 40 分鐘）；C 班跨日，
 * 下班時間早於上班時間，工時歸戶以上班日為準。
 */
const WORK_SHIFTS = [
  {
    code: 'A',
    name: 'A班',
    startMinute: 6 * 60,
    endMinute: 14 * 60,
    breakStartMinute: 0,
    breakEndMinute: 0,
  },
  {
    code: 'B',
    name: 'B班',
    startMinute: 14 * 60,
    endMinute: 22 * 60,
    breakStartMinute: 0,
    breakEndMinute: 0,
  },
  {
    code: 'C',
    name: 'C班',
    startMinute: 22 * 60,
    endMinute: 6 * 60,
    breakStartMinute: 0,
    breakEndMinute: 0,
  },
  {
    code: 'G',
    name: 'G班',
    startMinute: 8 * 60,
    endMinute: 16 * 60 + 40,
    breakStartMinute: 12 * 60,
    breakEndMinute: 12 * 60 + 40,
  },
  {
    code: 'G1',
    name: 'G1班',
    startMinute: 8 * 60,
    endMinute: 16 * 60,
    breakStartMinute: 0,
    breakEndMinute: 0,
  },
] as const;

/** 未指定時作為預設的班別。 */
const DEFAULT_SHIFT_CODE = 'G';

async function seedWorkSchedules() {
  for (const shift of WORK_SHIFTS) {
    await prisma.workSchedule.upsert({
      where: { code: shift.code },
      // 已存在時不覆寫：管理者可能已調整過緩衝分鐘數或工作日
      update: {},
      create: {
        ...shift,
        lateGraceMinutes: 10,
        earlyLeaveGraceMinutes: 0,
        workdays: [1, 2, 3, 4, 5],
        isDefault: false,
      },
    });
  }

  // 既有資料庫可能已有別的預設班表，此時不搶走預設身分
  const existingDefault = await prisma.workSchedule.findFirst({ where: { isDefault: true } });
  if (existingDefault) {
    console.log(
      `  班表：${WORK_SHIFTS.length} 個班別就緒，預設班表「${existingDefault.name}」維持不變`,
    );
    return existingDefault;
  }

  const fallback = await prisma.workSchedule.update({
    where: { code: DEFAULT_SHIFT_CODE },
    data: { isDefault: true },
  });
  console.log(`  班表：${WORK_SHIFTS.length} 個班別就緒，預設班表為「${fallback.name}」`);
  return fallback;
}

/**
 * 換班銜接的預設禁止組合：C 班（22:00–06:00）隔天不得接 A、G、G1 班。
 *
 * migration 也寫入相同組合，但全新環境跑 migration 時尚無班表，因此 seed 要再補一次。
 * 已存在的組合不重複建立；管理者刪除過的組合在下次 seed 時會被補回——
 * 與其他「既有資料不覆寫」的項目不同，這是刻意的：禁止組合是安全防線，寧可多擋。
 */
const DEFAULT_FORBIDDEN_TRANSITIONS: readonly [string, string][] = [
  ['C', 'A'],
  ['C', 'G'],
  ['C', 'G1'],
];

async function seedShiftTransitionRules() {
  const schedules = await prisma.workSchedule.findMany({
    where: { code: { in: [...new Set(DEFAULT_FORBIDDEN_TRANSITIONS.flat())] } },
    select: { id: true, code: true },
  });
  const idOf = new Map(schedules.map((s) => [s.code, s.id]));

  let count = 0;
  for (const [from, to] of DEFAULT_FORBIDDEN_TRANSITIONS) {
    const fromScheduleId = idOf.get(from);
    const toScheduleId = idOf.get(to);
    if (!fromScheduleId || !toScheduleId) continue;
    await prisma.shiftTransitionRule.upsert({
      where: { fromScheduleId_toScheduleId: { fromScheduleId, toScheduleId } },
      update: {},
      create: { fromScheduleId, toScheduleId },
    });
    count += 1;
  }
  console.log(`  換班銜接限制：${count} 組預設禁止組合就緒`);
}

async function seedLeaveTypes() {
  for (const type of SYSTEM_LEAVE_TYPES) {
    await prisma.leaveType.upsert({
      where: { code: type.code },
      // 已存在時不覆寫：管理者可能已調整過規則
      update: {},
      create: { ...type, allowedUnits: [...type.allowedUnits], isSystem: true },
    });
  }
  console.log(`  假別：${SYSTEM_LEAVE_TYPES.length} 種內建假別就緒`);
}

async function seedAnnualLeaveTiers() {
  for (const tier of ANNUAL_LEAVE_TIERS) {
    await prisma.annualLeaveTier.upsert({
      where: {
        effectiveFrom_minServiceMonths: {
          effectiveFrom: EFFECTIVE_FROM,
          minServiceMonths: tier.minServiceMonths,
        },
      },
      update: {},
      create: {
        effectiveFrom: EFFECTIVE_FROM,
        minServiceMonths: tier.minServiceMonths,
        maxServiceMonths: tier.maxServiceMonths ?? null,
        grantedDays: tier.grantedDays,
        incrementDaysPerYear: 'incrementDaysPerYear' in tier ? tier.incrementDaysPerYear : null,
        maxDays: 'maxDays' in tier ? tier.maxDays : null,
      },
    });
  }
  console.log(`  特休級距：${ANNUAL_LEAVE_TIERS.length} 組級距就緒`);
}

async function seedApprovalRules() {
  const leaveTypes = await prisma.leaveType.findMany({ select: { id: true, code: true } });
  const annual = leaveTypes.find((t) => t.code === 'annual');

  // 保底規則：每種單據類型各一條，適用於所有情況且不可刪除。
  // 少了任何一種，該類型的單據送出時會因找不到規則而失敗。
  const DEFAULT_RULE_NAMES: Record<RequestType, string> = {
    [RequestType.LEAVE]: '預設請假簽核',
    [RequestType.OVERTIME]: '預設加班簽核',
    [RequestType.MISSING_PUNCH]: '預設補卡簽核',
  };
  for (const requestType of ALL_REQUEST_TYPES) {
    const existing = await prisma.approvalFlowRule.findFirst({
      where: { requestType, isDefault: true },
    });
    if (!existing) {
      await prisma.approvalFlowRule.create({
        data: {
          name: DEFAULT_RULE_NAMES[requestType],
          requestType,
          requiredSteps: 1,
          isDefault: true,
        },
      });
    }
  }

  // 天數分級：特休超過三天（以標準班 8 小時計為 1440 分）加簽上一層主管
  if (annual) {
    const existing = await prisma.approvalFlowRule.findFirst({
      where: { requestType: 'leave', leaveTypeId: annual.id, isDefault: false },
    });
    if (!existing) {
      await prisma.approvalFlowRule.create({
        data: {
          name: '特休超過三天需兩關簽核',
          requestType: 'leave',
          leaveTypeId: annual.id,
          minMinutes: 1441,
          requiredSteps: 2,
        },
      });
    }
  }
  console.log('  簽核規則：預設規則與天數分級規則就緒');
}

async function seedSystemSettings() {
  await prisma.systemSettings.upsert({
    where: { id: 'singleton' },
    // 已存在時不覆寫：管理者可能已於後台調整過
    update: {},
    create: { id: 'singleton' },
  });
  console.log('  系統設定：單列設定就緒');
}

async function seedAdmin(workScheduleId: string) {
  const env = loadEnv();
  const email = env.DEFAULT_ADMIN_EMAIL.toLowerCase();

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    console.log(`  管理者：${email} 已存在，略過（不覆寫既有密碼）`);
    return;
  }

  await prisma.user.create({
    data: {
      email,
      employeeNo: env.DEFAULT_ADMIN_EMPLOYEE_NO,
      name: env.DEFAULT_ADMIN_NAME,
      passwordHash: await hashPassword(env.DEFAULT_ADMIN_PASSWORD),
      role: 'admin',
      status: 'active',
      locale: env.DEFAULT_LOCALE,
      hireDate: new Date('2020-01-01T00:00:00Z'),
      // 密碼由部署者透過環境變數指定，不需強制更改
      mustChangePassword: false,
      workScheduleId,
    },
  });
  console.log(`  管理者：已建立 ${email}`);
}

async function main() {
  console.log('[seed] 建立初始資料...');
  const schedule = await seedWorkSchedules();
  await seedShiftTransitionRules();
  await seedLeaveTypes();
  await seedAnnualLeaveTiers();
  await seedApprovalRules();
  await seedSystemSettings();
  await seedAdmin(schedule.id);
  console.log('[seed] 完成。');
}

main()
  .catch((error) => {
    console.error('[seed] 失敗：', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
