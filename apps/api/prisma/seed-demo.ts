import {
  AttendanceStatus,
  CompensationType,
  LeaveTypeCode,
  LeaveUnit,
  MissingPunchSide,
  RequestStatus,
  minutesToTime,
} from '@ams/shared';
import { PrismaClient } from '@prisma/client';
import { addDays, atMinuteOfDay, fromBusinessDate, toBusinessDate } from '../src/lib/datetime';
import { hashPassword } from '../src/lib/password';
import { isWorkingDay } from '../src/modules/calendar/calendar.service';
import { grantStatutoryAnnualLeave } from '../src/modules/balance/grant.service';
import { createMissingPunchRequest } from '../src/modules/attendance/missing-punch.service';
import { createLeaveRequest } from '../src/modules/leave/leave.service';
import { createOvertimeRequest } from '../src/modules/overtime/overtime.service';

/**
 * 示範組織：多個部門、依簽核權限排成多層的管理鏈，以及幾張待簽單據。
 *
 * 目的是讓開發者能立刻以不同身分登入測試簽核情境，不必逐一建立帳號、
 * 到收信匣取一次性密碼再改密碼。因此這裡直接寫入資料庫並設定已知密碼、
 * 關閉首次強制改密碼——這是**開發專用**的捷徑，正式環境會拒絕執行。
 *
 * 與 seed.ts 一樣具備冪等性：以 email 與部門名稱為鍵，重複執行不產生重複資料。
 */

const prisma = new PrismaClient();

/** 所有示範帳號共用的密碼。符合「至少 8 字元、須含英文與數字」的政策。 */
const DEMO_PASSWORD = 'Demo1234';

/** 示範資料一律使用此 email 網域，方便辨識與日後清除。 */
const DOMAIN = 'demo.local';

interface DeptSpec {
  name: string;
  children?: DeptSpec[];
}

/** 部門樹。部門決定報表篩選與可視範圍，簽核關卡則看 managerId。 */
const DEPARTMENTS: DeptSpec[] = [
  {
    name: '示範總部',
    children: [
      { name: '技術處', children: [{ name: '研發部' }, { name: '品保部' }] },
      { name: '營運處', children: [{ name: '業務部' }, { name: '人資部' }] },
    ],
  },
];

interface UserSpec {
  key: string;
  name: string;
  department: string;
  /** 直屬主管的 key。null 表示組織最頂層，其單據無人可簽 */
  manager: string | null;
  role?: string;
  /** 到職日決定特休級距。刻意避開「最近一次級距核給已過期」的到職日 */
  hireDate: string;
}

/**
 * 管理鏈。簽核關卡由此推導：第一關為直屬主管，需加簽時第二關為主管的主管。
 *
 * 刻意做到四層，才測得到「特休超過門檻天數自動加簽上層」這類分級規則；
 * 同一層放兩人以上，才測得到代理人與主管可視範圍只涵蓋自己的下屬。
 */
const USERS: UserSpec[] = [
  { key: 'ceo', name: '示範-總經理', department: '示範總部', manager: null, role: 'admin', hireDate: '2023-01-01' }, // prettier-ignore

  { key: 'cto', name: '示範-技術總監', department: '技術處', manager: 'ceo', hireDate: '2023-01-01' }, // prettier-ignore
  { key: 'rdmgr', name: '示範-研發經理', department: '研發部', manager: 'cto', hireDate: '2023-03-01' }, // prettier-ignore
  { key: 'dev1', name: '示範-前端工程師', department: '研發部', manager: 'rdmgr', hireDate: '2023-06-01' }, // prettier-ignore
  { key: 'dev2', name: '示範-後端工程師', department: '研發部', manager: 'rdmgr', hireDate: '2024-06-01' }, // prettier-ignore
  { key: 'dev3', name: '示範-資料工程師', department: '研發部', manager: 'rdmgr', hireDate: '2025-03-01' }, // prettier-ignore
  { key: 'qamgr', name: '示範-品保經理', department: '品保部', manager: 'cto', hireDate: '2023-03-01' }, // prettier-ignore
  { key: 'qa1', name: '示範-測試工程師', department: '品保部', manager: 'qamgr', hireDate: '2025-06-01' }, // prettier-ignore

  { key: 'coo', name: '示範-營運總監', department: '營運處', manager: 'ceo', hireDate: '2023-01-01' }, // prettier-ignore
  { key: 'salesmgr', name: '示範-業務經理', department: '業務部', manager: 'coo', hireDate: '2023-03-01' }, // prettier-ignore
  { key: 'rep1', name: '示範-業務專員A', department: '業務部', manager: 'salesmgr', hireDate: '2023-06-01' }, // prettier-ignore
  { key: 'rep2', name: '示範-業務專員B', department: '業務部', manager: 'salesmgr', hireDate: '2024-06-01' }, // prettier-ignore
  { key: 'hr', name: '示範-人資專員', department: '人資部', manager: 'coo', role: 'admin', hireDate: '2023-06-01' }, // prettier-ignore
];

const emailOf = (key: string) => `${key}@${DOMAIN}`;

async function seedDepartments(): Promise<Map<string, string>> {
  const ids = new Map<string, string>();

  async function walk(specs: DeptSpec[], parentId: string | null) {
    for (const spec of specs) {
      // 部門名稱沒有唯一索引，無法 upsert，改以名稱查詢後決定新增或更新
      const existing = await prisma.department.findFirst({ where: { name: spec.name } });
      const dept = existing
        ? await prisma.department.update({ where: { id: existing.id }, data: { parentId } })
        : await prisma.department.create({ data: { name: spec.name, parentId } });
      ids.set(spec.name, dept.id);
      if (spec.children) await walk(spec.children, dept.id);
    }
  }

  await walk(DEPARTMENTS, null);
  console.log(`  部門：${ids.size} 個就緒`);
  return ids;
}

async function seedUsers(deptIds: Map<string, string>): Promise<Map<string, string>> {
  const schedule = await prisma.workSchedule.findFirst({ where: { isDefault: true } });
  if (!schedule) throw new Error('找不到預設班表，請先執行 npm run db:seed');

  const passwordHash = await hashPassword(DEMO_PASSWORD);
  const ids = new Map<string, string>();

  // 先建立所有人（暫不設主管），再回頭補上管理鏈，避免建立順序相依
  for (const spec of USERS) {
    const email = emailOf(spec.key);
    const data = {
      name: spec.name,
      employeeNo: 'D-' + spec.key.toUpperCase(),
      departmentId: deptIds.get(spec.department) ?? null,
      workScheduleId: schedule.id,
      hireDate: fromBusinessDate(spec.hireDate),
      role: spec.role ?? 'employee',
      status: 'active',
      passwordHash,
      // 示範帳號要能直接登入，因此不走首次強制改密碼
      mustChangePassword: false,
      locale: 'zh-TW',
    };
    const user = await prisma.user.upsert({ where: { email }, update: data, create: { email, ...data } }); // prettier-ignore
    ids.set(spec.key, user.id);
  }

  for (const spec of USERS) {
    await prisma.user.update({
      where: { id: ids.get(spec.key)! },
      data: { managerId: spec.manager ? (ids.get(spec.manager) ?? null) : null },
    });
  }

  // 依到職日核給特休，讓示範帳號一登入就有額度可請
  let granted = 0;
  for (const id of ids.values()) granted += await grantStatutoryAnnualLeave(prisma, id);
  console.log(`  使用者：${ids.size} 位就緒，本次新核給特休 ${granted} 筆`);
  return ids;
}

/**
 * 以某位使用者的班表與行事曆為準，取距今第 n 個工作日。
 *
 * offset 為正往未來找、為負往過去找。請假與補卡都只接受工作日，
 * 若寫死「三天後」會在遇到週末或國定假日時整批示範單據建不起來。
 */
async function nthWorkday(userId: string, offset: number, from?: string): Promise<string> {
  const step = offset > 0 ? 1 : -1;
  let date = from ?? toBusinessDate(new Date());
  let found = 0;
  // offset 為 0 表示「這一天本身若非工作日則往後找」
  if (offset === 0 && (await isWorkingDay(prisma, userId, date)).isWorkingDay) return date;
  const target = Math.max(1, Math.abs(offset));
  for (let guard = 0; guard < 60 && found < target; guard += 1) {
    date = addDays(date, offset === 0 ? 1 : step);
    if ((await isWorkingDay(prisma, userId, date)).isWorkingDay) found += 1;
  }
  if (found < target) throw new Error('找不到足夠的工作日');
  return date;
}

/**
 * 建立幾張待簽單據，讓主管帳號一登入就有東西可簽。
 *
 * 一律走正式的 service，關卡展開、額度檢核與規則都與使用者實際操作完全相同；
 * 任一張因規則被拒時只記錄原因並繼續，不讓整批示範資料失敗。
 */
async function seedPendingRequests(userIds: Map<string, string>) {
  const existing = await prisma.leaveRequest.count({
    where: { user: { email: { endsWith: '@' + DOMAIN } }, status: RequestStatus.PENDING },
  });
  if (existing > 0) {
    console.log('  待簽單據：已存在，略過');
    return;
  }

  const types = await prisma.leaveType.findMany({
    select: { id: true, code: true, requiredDaysInAdvance: true },
  });
  const typeOf = (code: string) => types.find((x) => x.code === code);
  const schedule = await prisma.workSchedule.findFirstOrThrow({ where: { isDefault: true } });

  const created: string[] = [];
  const attempt = async (label: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
      created.push(label);
    } catch (e) {
      console.log(`    · 跳過「${label}」：${(e as Error).message}`);
    }
  };

  const annual = typeOf(LeaveTypeCode.ANNUAL);
  const personal = typeOf(LeaveTypeCode.PERSONAL);

  // 1. 特休連續數日 → 天數超過門檻，應展開兩關（研發經理 → 技術總監）
  if (annual) {
    await attempt('dev1 特休多日（應展開兩關）', async () => {
      // 起日必須滿足該假別的提前申請天數，否則會被 insufficient_advance_notice 擋下
      const earliest = addDays(toBusinessDate(new Date()), annual.requiredDaysInAdvance);
      const start = await nthWorkday(userIds.get('dev1')!, 0, earliest);
      const end = await nthWorkday(userIds.get('dev1')!, 4, start);
      await createLeaveRequest(prisma, {
        userId: userIds.get('dev1')!,
        leaveTypeId: annual.id,
        unit: LeaveUnit.FULL_DAY,
        startDate: start,
        endDate: end,
        reason: '示範資料：特休多日，測試加簽上層主管',
        deputyId: userIds.get('dev2')!,
      });
    });
  }

  // 2. 事假上半天 → 一關（研發經理）
  if (personal) {
    await attempt('dev2 事假上半天（一關）', async () => {
      await createLeaveRequest(prisma, {
        userId: userIds.get('dev2')!,
        leaveTypeId: personal.id,
        unit: LeaveUnit.HALF_DAY_AM,
        startDate: await nthWorkday(
          userIds.get('dev2')!,
          0,
          addDays(toBusinessDate(new Date()), personal.requiredDaysInAdvance + 2),
        ),
        reason: '示範資料：事假上半天，測試單關簽核',
      });
    });
  }

  // 3. 加班轉補休 → 一關（業務經理），核准後應產生補休額度
  await attempt('rep1 加班 2 小時（轉補休）', async () => {
    const day = await nthWorkday(userIds.get('rep1')!, 2);
    await createOvertimeRequest(prisma, {
      userId: userIds.get('rep1')!,
      startAt: atMinuteOfDay(day, schedule.endMinute),
      endAt: atMinuteOfDay(day, schedule.endMinute + 120),
      reason: '示範資料：加班兩小時並選擇轉補休',
      compensationType: CompensationType.COMP_OFF,
    });
  });

  // 4. 補卡 → 一關（研發經理）。先造出一天只有上班卡的缺卡紀錄當作前提
  await attempt('dev3 補卡申請（忘打下班卡）', async () => {
    const userId = userIds.get('dev3')!;
    const day = await nthWorkday(userId, -2);
    await prisma.attendanceRecord.upsert({
      where: { userId_workDate: { userId, workDate: fromBusinessDate(day) } },
      update: {},
      create: {
        userId,
        workDate: fromBusinessDate(day),
        clockInAt: atMinuteOfDay(day, schedule.startMinute),
        status: AttendanceStatus.MISSING_PUNCH,
      },
    });
    await createMissingPunchRequest(prisma, {
      userId,
      workDate: day,
      side: MissingPunchSide.CLOCK_OUT,
      punchTime: minutesToTime(schedule.endMinute),
      reason: '示範資料：忘記打下班卡',
    });
  });

  console.log(`  待簽單據：${created.length} 張`);
  for (const c of created) console.log('    · ' + c);
}

/** 對齊寬度時把中文字算作兩格，讓終端機輸出的表格不會歪掉。 */
function pad(text: string, width: number): string {
  // eslint-disable-next-line no-control-regex
  const visual = text.length + (text.match(/[^\x00-\xff]/g)?.length ?? 0);
  return text + ' '.repeat(Math.max(1, width - visual));
}

async function main() {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('示範資料使用固定密碼，拒絕在正式環境執行');
  }

  console.log('[demo] 建立示範組織…');
  const deptIds = await seedDepartments();
  const userIds = await seedUsers(deptIds);
  await seedPendingRequests(userIds);

  console.log(`\n登入密碼一律為 ${DEMO_PASSWORD}\n`);
  console.log(
    '  ' + pad('身分', 22) + pad('email', 26) + pad('部門', 14) + pad('直屬主管（第一關）', 22),
  );
  console.log('  ' + '-'.repeat(80));
  for (const u of USERS) {
    const mgr = u.manager ? USERS.find((x) => x.key === u.manager)!.name.replace('示範-', '') : '—';
    const label = u.name.replace('示範-', '') + (u.role === 'admin' ? '（管理者）' : '');
    console.log('  ' + pad(label, 22) + pad(emailOf(u.key), 26) + pad(u.department, 14) + mgr);
  }
  console.log(`\n[demo] 完成（今日 ${toBusinessDate(new Date())}）。`);
}

main()
  .catch((e) => {
    console.error('[demo] 失敗：', e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
