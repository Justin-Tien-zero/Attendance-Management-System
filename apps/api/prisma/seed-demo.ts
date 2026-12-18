import {
  AttendanceStatus,
  CompensationType,
  LeaveTypeCode,
  LeaveUnit,
  Locale,
  MissingPunchSide,
  RequestStatus,
  minutesToTime,
  type MobilityTaskActionInput,
} from '@ams/shared';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { PrismaClient } from '@prisma/client';
import { addDays, atMinuteOfDay, fromBusinessDate, toBusinessDate } from '../src/lib/datetime';
import { hashPassword } from '../src/lib/password';
import { isWorkingDay } from '../src/modules/calendar/calendar.service';
import { grantStatutoryAnnualLeave } from '../src/modules/balance/grant.service';
import { createMissingPunchRequest } from '../src/modules/attendance/missing-punch.service';
import { createLeaveRequest } from '../src/modules/leave/leave.service';
import { createOvertimeRequest } from '../src/modules/overtime/overtime.service';
import { assignShifts } from '../src/modules/shift/shift.service';
import { addMember, createCase, createEvent } from '../src/modules/mobility/case.service';
import { grantCoordinator } from '../src/modules/mobility/coordinator.service';
import { parsePlaybookFile } from '../src/modules/mobility/playbook-file';
import { importPlaybook } from '../src/modules/mobility/playbook-import';
import { applyTaskAction } from '../src/modules/mobility/task.service';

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

/** 示範證明文件的內容：最小的有效 PDF，只為了讓下載有東西可開 */
const DEMO_PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n',
);

/** 示範資料一律使用此 email 網域，方便辨識與日後清除。 */
const DOMAIN = 'demo.local';

/** 產生多久的出勤歷史。涵蓋一季，足以讓「近 90 天」與「本月」都有資料 */
const ATTENDANCE_HISTORY_DAYS = 120;

/** 未指定所屬群組者的缺勤傾向 */
const DEFAULT_ABSENCE_RATE = 0.04;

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
      {
        name: '製造處',
        children: [{ name: '產線一課' }, { name: '產線二課' }, { name: '設備課' }],
      },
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
  /** 班別代碼。未指定時套用預設班表 */
  shift?: string;
  gender?: string;
  /** 離職日。有值者狀態為離職，供離職率與人數趨勢有東西可算 */
  terminationDate?: string;
  /** 介面語系偏好。未指定時為繁體中文 */
  locale?: Locale;
}

/**
 * 管理鏈。簽核關卡由此推導：第一關為直屬主管，需加簽時第二關為主管的主管。
 *
 * 刻意做到四層，才測得到「特休超過門檻天數自動加簽上層」這類分級規則；
 * 同一層放兩人以上，才測得到代理人與主管可視範圍只涵蓋自己的下屬。
 */
const CORE_USERS: UserSpec[] = [
  { key: 'ceo', name: '示範-總經理', department: '示範總部', manager: null, role: 'admin', hireDate: '2023-01-01', shift: 'G', gender: 'male' }, // prettier-ignore

  { key: 'cto', name: '示範-技術總監', department: '技術處', manager: 'ceo', hireDate: '2023-01-01', shift: 'G', gender: 'female' }, // prettier-ignore
  { key: 'rdmgr', name: '示範-研發經理', department: '研發部', manager: 'cto', hireDate: '2023-03-01', shift: 'G', gender: 'male' }, // prettier-ignore
  { key: 'dev1', name: '示範-前端工程師', department: '研發部', manager: 'rdmgr', hireDate: '2023-06-01', shift: 'G', gender: 'female' }, // prettier-ignore
  { key: 'dev2', name: '示範-後端工程師', department: '研發部', manager: 'rdmgr', hireDate: '2024-06-01', shift: 'G1', gender: 'male' }, // prettier-ignore
  { key: 'dev3', name: '示範-資料工程師', department: '研發部', manager: 'rdmgr', hireDate: '2025-03-01', shift: 'G1', gender: 'other' }, // prettier-ignore
  { key: 'qamgr', name: '示範-品保經理', department: '品保部', manager: 'cto', hireDate: '2023-03-01', shift: 'G', gender: 'female' }, // prettier-ignore
  { key: 'qa1', name: '示範-測試工程師', department: '品保部', manager: 'qamgr', hireDate: '2025-06-01', shift: 'G1', gender: 'male' }, // prettier-ignore
  // 日文介面的示範帳號：登入即為日文，郵件也以日文寄送
  { key: 'jp1', name: '示範-日籍工程師', department: '研發部', manager: 'rdmgr', hireDate: '2025-04-01', shift: 'G', gender: 'male', locale: Locale.JA }, // prettier-ignore

  { key: 'coo', name: '示範-營運總監', department: '營運處', manager: 'ceo', hireDate: '2023-01-01', shift: 'G', gender: 'male' }, // prettier-ignore
  { key: 'salesmgr', name: '示範-業務經理', department: '業務部', manager: 'coo', hireDate: '2023-03-01', shift: 'G', gender: 'female' }, // prettier-ignore
  { key: 'rep1', name: '示範-業務專員A', department: '業務部', manager: 'salesmgr', hireDate: '2023-06-01', shift: 'G', gender: 'male' }, // prettier-ignore
  { key: 'rep2', name: '示範-業務專員B', department: '業務部', manager: 'salesmgr', hireDate: '2024-06-01', shift: 'G', gender: 'female' }, // prettier-ignore
  { key: 'hr', name: '示範-人資專員', department: '人資部', manager: 'coo', role: 'admin', hireDate: '2023-06-01', shift: 'G', gender: 'female' }, // prettier-ignore
  // 外派承辦人：刻意不是管理者，承辦權限依國家授予（見 seedMobility），才驗證得出權限是否生效
  { key: 'mob', name: '示範-外派專員', department: '人資部', manager: 'hr', hireDate: '2024-09-01', shift: 'G', gender: 'female' }, // prettier-ignore

  // 製造處：三班制的主管，讓依班別的出勤率有對照組
  { key: 'mfgmgr', name: '示範-製造處長', department: '製造處', manager: 'ceo', hireDate: '2022-05-01', shift: 'G', gender: 'male' }, // prettier-ignore
  { key: 'line1mgr', name: '示範-產線一課長', department: '產線一課', manager: 'mfgmgr', hireDate: '2022-09-01', shift: 'A', gender: 'female' }, // prettier-ignore
  { key: 'line2mgr', name: '示範-產線二課長', department: '產線二課', manager: 'mfgmgr', hireDate: '2023-02-01', shift: 'B', gender: 'male' }, // prettier-ignore
  { key: 'eqmgr', name: '示範-設備課長', department: '設備課', manager: 'mfgmgr', hireDate: '2023-04-01', shift: 'C', gender: 'male' }, // prettier-ignore
  // 排班助理：由管理者授予產線一課與產線二課的調班權限（見 seedShiftScheduling）
  { key: 'mfgasst', name: '示範-製造處助理', department: '製造處', manager: 'mfgmgr', hireDate: '2024-02-01', shift: 'G', gender: 'female' }, // prettier-ignore
];

/**
 * 產線人員的產生規則。
 *
 * 儀表板的每一張圖都需要足夠的樣本才看得出差異：只有十幾個人時，
 * 離職率不是 0 就是暴衝、部門環圈圖只有兩三塊、各班別的出勤率也分不出高低。
 * 因此依下列規則程式化產生一批人員，涵蓋各班別、各性別與不同年資。
 */
interface CohortSpec {
  /**
   * 帳號代號的前綴，後接兩位流水號（aop01@demo.local）。
   * 必須逐群組明確指定：曾以班別推導，結果品保部與業務部同為 G 班，
   * 兩群產生相同代號，後者把前者的帳號整批覆寫掉。
   */
  keyPrefix: string;
  department: string;
  manager: string;
  shift: string;
  count: number;
  /** 該群組的缺勤傾向，0 至 1。用來讓各班別的出勤率有明顯差異 */
  absenceRate: number;
}

const COHORTS: CohortSpec[] = [
  { keyPrefix: 'aop', department: '產線一課', manager: 'line1mgr', shift: 'A', count: 14, absenceRate: 0.03 }, // prettier-ignore
  { keyPrefix: 'bop', department: '產線二課', manager: 'line2mgr', shift: 'B', count: 12, absenceRate: 0.06 }, // prettier-ignore
  // 大夜班的缺勤率刻意最高，讓「依班別的出勤率」一眼看得出問題班別
  { keyPrefix: 'cop', department: '設備課', manager: 'eqmgr', shift: 'C', count: 10, absenceRate: 0.11 }, // prettier-ignore
  { keyPrefix: 'g1op', department: '研發部', manager: 'rdmgr', shift: 'G1', count: 6, absenceRate: 0.02 }, // prettier-ignore
  { keyPrefix: 'qaop', department: '品保部', manager: 'qamgr', shift: 'G', count: 5, absenceRate: 0.04 }, // prettier-ignore
  { keyPrefix: 'gop', department: '業務部', manager: 'salesmgr', shift: 'G', count: 5, absenceRate: 0.05 }, // prettier-ignore
];

/**
 * 可重現的偽亂數。
 *
 * 用固定種子而非 Math.random()：重複執行必須產生同一批人與同一組出勤紀錄，
 * 否則每次跑完儀表板的數字都不一樣，就沒辦法拿來驗證。
 */
function makeRandom(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

const GENDER_POOL = ['male', 'female', 'female', 'male', 'other', 'undisclosed'];

/** 依群組規則展開出所有產線人員。 */
function buildCohortUsers(): (UserSpec & { absenceRate: number })[] {
  const random = makeRandom(20260926);
  const users: (UserSpec & { absenceRate: number })[] = [];
  const now = new Date();

  for (const cohort of COHORTS) {
    for (let i = 1; i <= cohort.count; i += 1) {
      const key = cohort.keyPrefix + String(i).padStart(2, '0');

      // 到職日散佈於過去 1 至 8 年，讓平均年資與人數趨勢有變化
      const hire = new Date(
        Date.UTC(
          now.getUTCFullYear() - (1 + Math.floor(random() * 7)),
          now.getUTCMonth() - Math.floor(random() * 12),
          1 + Math.floor(random() * 27),
        ),
      );

      // 約六分之一的人員在過去一年內離職，離職率才不會是 0
      const resigns = random() < 0.17;
      const termination = resigns
        ? new Date(
            Date.UTC(
              now.getUTCFullYear(),
              now.getUTCMonth() - Math.floor(random() * 11),
              1 + Math.floor(random() * 27),
            ),
          )
        : null;

      users.push({
        key,
        // 名稱帶部門：同班別的人分屬不同部門時，名稱才不會重複
        name: `示範-${cohort.department}${cohort.shift}班作業員${String(i).padStart(2, '0')}`,
        department: cohort.department,
        manager: cohort.manager,
        hireDate: hire.toISOString().slice(0, 10),
        shift: cohort.shift,
        gender: GENDER_POOL[Math.floor(random() * GENDER_POOL.length)],
        // 離職日早於到職日的組合不成立，出現時視為未離職
        ...(termination && termination > hire
          ? { terminationDate: termination.toISOString().slice(0, 10) }
          : {}),
        absenceRate: cohort.absenceRate,
      });
    }
  }

  return users;
}

const COHORT_USERS = buildCohortUsers();
const USERS: UserSpec[] = [...CORE_USERS, ...COHORT_USERS];

// 代號重複時 upsert 會靜默覆寫前一個人，必須在寫入前擋下
const duplicateKeys = USERS.map((u) => u.key).filter((k, i, all) => all.indexOf(k) !== i);
if (duplicateKeys.length > 0) throw new Error('示範帳號代號重複：' + duplicateKeys.join(', '));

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

  // 依代碼取班表，讓示範人員分佈在五個班別上
  const byCode = new Map(
    (await prisma.workSchedule.findMany({ where: { code: { not: null } } })).map((s) => [
      s.code!,
      s.id,
    ]),
  );

  const passwordHash = await hashPassword(DEMO_PASSWORD);
  const ids = new Map<string, string>();

  // 先建立所有人（暫不設主管），再回頭補上管理鏈，避免建立順序相依
  for (const spec of USERS) {
    const email = emailOf(spec.key);
    const data = {
      name: spec.name,
      employeeNo: 'D-' + spec.key.toUpperCase(),
      departmentId: deptIds.get(spec.department) ?? null,
      workScheduleId: (spec.shift ? byCode.get(spec.shift) : undefined) ?? schedule.id,
      hireDate: fromBusinessDate(spec.hireDate),
      role: spec.role ?? 'employee',
      gender: spec.gender ?? 'undisclosed',
      // 有離職日者狀態即為離職，兩者必須一致才算得出離職率
      status: spec.terminationDate ? 'resigned' : 'active',
      terminationDate: spec.terminationDate ? fromBusinessDate(spec.terminationDate) : null,
      passwordHash,
      // 示範帳號要能直接登入，因此不走首次強制改密碼
      mustChangePassword: false,
      locale: spec.locale ?? Locale.ZH_TW,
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
 * 過去一段期間的出勤紀錄。
 *
 * 沒有這批資料時，儀表板的每一個出勤率都會是 0%：應出勤日算得出來，
 * 但沒有任何打卡紀錄，逐日判定一律落在「缺勤」。
 *
 * 各群組的缺勤率刻意不同（見 COHORTS），讓依部門與依班別的長條圖分得出高低。
 */
async function seedAttendanceHistory(): Promise<void> {
  const today = toBusinessDate(new Date());
  const earliest = addDays(today, -ATTENDANCE_HISTORY_DAYS);

  const existing = await prisma.attendanceRecord.count({
    where: { workDate: { gte: fromBusinessDate(earliest) } },
  });
  if (existing > ATTENDANCE_HISTORY_DAYS) {
    console.log(`  出勤紀錄：近 ${ATTENDANCE_HISTORY_DAYS} 天已有 ${existing} 筆，略過`);
    return;
  }

  const schedules = new Map((await prisma.workSchedule.findMany()).map((s) => [s.id, s] as const));
  const holidayByDate = new Map(
    (await prisma.holiday.findMany()).map((h) => [toBusinessDate(h.date), h.type] as const),
  );

  // 示範群組各有不同的缺勤傾向，讓依班別與依部門的長條圖分得出高低
  const absenceByEmail = new Map(COHORT_USERS.map((u) => [emailOf(u.key), u.absenceRate] as const));

  // 涵蓋全部使用者而非只有示範帳號：留下一批完全沒有打卡紀錄的人，
  // 會讓他們每個工作日都被判為曠職，把整體出勤率拉到失真的低點。
  const users = await prisma.user.findMany({
    select: {
      id: true,
      email: true,
      hireDate: true,
      terminationDate: true,
      workScheduleId: true,
    },
  });

  const dates: string[] = [];
  for (let i = ATTENDANCE_HISTORY_DAYS; i >= 1; i -= 1) dates.push(addDays(today, -i));

  const rows: {
    userId: string;
    workDate: Date;
    clockInAt: Date;
    clockOutAt: Date;
    workMinutes: number;
    status: string;
  }[] = [];

  for (const user of users) {
    const schedule = schedules.get(user.workScheduleId);
    if (!schedule) continue;

    const hireDate = toBusinessDate(user.hireDate);
    const terminationDate = user.terminationDate ? toBusinessDate(user.terminationDate) : null;
    const absenceRate = absenceByEmail.get(user.email) ?? DEFAULT_ABSENCE_RATE;
    // 每人一組獨立且可重現的序列，重跑時同一個人得到同一組出勤
    const random = makeRandom(hashKey(user.email));

    for (const date of dates) {
      // 到職前與離職後不該有出勤紀錄
      if (date < hireDate) continue;
      if (terminationDate && date > terminationDate) continue;

      const weekday = new Date(date + 'T00:00:00Z').getUTCDay();
      const holidayType = holidayByDate.get(date);
      const isWorkday =
        holidayType === 'makeup_workday' ||
        (holidayType !== 'holiday' && schedule.workdays.includes(weekday));
      if (!isWorkday) continue;

      // 缺勤：不建立任何紀錄，逐日判定自然會算成曠職
      if (random() < absenceRate) continue;

      // 少數人會遲到幾分鐘，讓出勤紀錄不是千篇一律
      const lateMinutes = random() < 0.12 ? 5 + Math.floor(random() * 25) : 0;
      const breakMinutes = schedule.breakEndMinute - schedule.breakStartMinute;
      const span =
        schedule.endMinute > schedule.startMinute
          ? schedule.endMinute - schedule.startMinute
          : 1440 - schedule.startMinute + schedule.endMinute;

      rows.push({
        userId: user.id,
        workDate: fromBusinessDate(date),
        clockInAt: atMinuteOfDay(date, schedule.startMinute + lateMinutes),
        clockOutAt: atMinuteOfDay(date, schedule.endMinute),
        workMinutes: span - breakMinutes - lateMinutes,
        status: lateMinutes > schedule.lateGraceMinutes ? 'late' : 'normal',
      });
    }
  }

  // skipDuplicates 讓重複執行不會撞上 (user_id, work_date) 的唯一鍵
  const result = await prisma.attendanceRecord.createMany({ data: rows, skipDuplicates: true });
  console.log(
    `  出勤紀錄：新增 ${result.count} 筆，涵蓋 ${users.length} 位使用者過去 ${ATTENDANCE_HISTORY_DAYS} 天`,
  );
}

/** 由字串產生穩定的種子，讓同一個人每次都得到同一組出勤。 */
function hashKey(key: string): number {
  let hash = 2166136261;
  for (let i = 0; i < key.length; i += 1) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash;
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
    // 出勤歷史已為這一天建了完整紀錄，必須把下班卡抹掉才有得補
    await prisma.attendanceRecord.upsert({
      where: { userId_workDate: { userId, workDate: fromBusinessDate(day) } },
      update: {
        clockOutAt: null,
        workMinutes: null,
        status: AttendanceStatus.MISSING_PUNCH,
      },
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
/**
 * 調班示範：授予製造處助理兩個產線課的調班權限，並排幾筆未來的調班。
 *
 * 調班走正式的 assignShifts（以總經理身分），規則與排班表上的操作相同。
 * 重複執行時指定的班別已經生效，assignShifts 視為沒有變更，不會產生重複資料。
 */
async function seedShiftScheduling(userIds: Map<string, string>) {
  const assistantId = userIds.get('mfgasst')!;
  const ceoId = userIds.get('ceo')!;
  const departments = await prisma.department.findMany({
    where: { name: { in: ['產線一課', '產線二課'] } },
    select: { id: true, name: true },
  });
  await prisma.shiftEditorDepartment.createMany({
    data: departments.map((d) => ({ userId: assistantId, departmentId: d.id, grantedById: ceoId })),
    skipDuplicates: true,
  });

  // 產線二課（基本 B 班）兩位在職人員，接下來三個工作日支援 A 班。B→A、A→B 都不在禁止組合內
  const a = await prisma.workSchedule.findUnique({ where: { code: 'A' } });
  const line2 = departments.find((d) => d.name === '產線二課');
  if (!a || !line2) return;
  const members = await prisma.user.findMany({
    where: { departmentId: line2.id, status: 'active', managerId: userIds.get('line2mgr') },
    orderBy: { employeeNo: 'asc' },
    take: 2,
    select: { id: true },
  });

  const items: { userId: string; date: string; workScheduleId: string }[] = [];
  for (const m of members) {
    for (const offset of [1, 2, 3]) {
      items.push({ userId: m.id, date: await nthWorkday(m.id, offset), workScheduleId: a.id });
    }
  }
  try {
    const result = await assignShifts(
      prisma,
      { userId: ceoId, role: 'admin' },
      {
        items,
        reason: '示範：支援早班',
      },
    );
    console.log(`  調班：助理已授權 ${departments.length} 個部門，新增 ${result.changed} 筆調班`);
  } catch (e) {
    console.log(`  調班：略過（${(e as Error).message}）`);
  }
}

/**
 * 外派示範：匯入正式手冊、授予外派專員日本與印度的承辦權限，並建立兩件案件。
 *
 * - 赴熊本的後端工程師攜配偶與子女：抵達在 20 天前，部分完成、一筆逾期（子女的被扶養者申報）、
 *   一筆卡關（子女就學）、兩筆即將到期；兩次住址變更讓第一次搬家尚未完成的待辦變成「已被取代」。
 * - 赴印度的業務專員：抵達在未來，展示抵達前的步驟與以小時計的 Form III（舊稱 Form C）。
 *
 * 手冊用的是 `apps/api/mobility-playbooks/` 下經審閱者查證的正式版，示範畫面上的法源與期限
 * 都是真實內容；待辦依正式手冊的步驟代碼操作，手冊改了代碼這裡要跟著改。
 *
 * 案件、事件與待辦動作一律以外派專員的身分走正式 service，規則與畫面上的操作相同；
 * 只有證明文件是直接寫入（上傳端點在路由層，seed 沒有 HTTP 請求可用）。
 * 外派者已有任何案件時整段略過，重複執行不會產生重複案件。
 */
async function seedMobility(userIds: Map<string, string>) {
  const ceo = { userId: userIds.get('ceo')!, role: 'admin' as const };
  const mob = { userId: userIds.get('mob')!, role: 'employee' as const };

  // 1. 正式手冊。已被案件採用的版本不能再取代，視為已匯入；
  //    sourceFile 與 `npm run mobility:import` 記錄的路徑相同
  const dir = join(__dirname, '..', 'mobility-playbooks');
  for (const name of readdirSync(dir).filter((f) => f.endsWith('.yaml'))) {
    const parsed = parsePlaybookFile(readFileSync(join(dir, name), 'utf8'));
    if (!parsed.ok) throw new Error(`手冊 ${name} 格式錯誤：${JSON.stringify(parsed.errors)}`);
    const result = await importPlaybook(prisma, parsed.file, {
      sourceFile: `apps/api/mobility-playbooks/${name}`,
    });
    if (!result.ok && result.reason === 'invalid') {
      throw new Error(`手冊 ${name} 檢核未通過：${JSON.stringify(result.issues)}`);
    }
  }

  // 2. 承辦權限（以總經理的管理者身分授予，會留下稽核紀錄）
  for (const country of ['JP', 'IN'] as const) {
    await grantCoordinator(prisma, ceo, mob.userId, country);
  }

  const engineer = userIds.get('dev2')!;
  const sales = userIds.get('rep2')!;
  // 逐案判斷：外派者已有任何案件就不再建立，重跑 seed 不會產生重複案件
  const hasCase = async (assigneeId: string) =>
    (await prisma.mobilityCase.count({ where: { assigneeId } })) > 0;

  const today = toBusinessDate(new Date());
  const day = (offset: number) => addDays(today, offset);

  const tasksOf = (caseId: string) =>
    prisma.mobilityTask.findMany({
      where: { caseId },
      select: {
        id: true,
        status: true,
        memberId: true,
        eventId: true,
        stepTemplate: { select: { code: true } },
      },
    });
  type Row = Awaited<ReturnType<typeof tasksOf>>[number];
  // 找不到就丟錯：手冊改了步驟代碼時，示範資料應該建不起來，而不是靜默少做幾步
  const pick = (rows: Row[], code: string, memberId?: string | null, eventId?: string) => {
    const found = rows.filter(
      (r) =>
        r.stepTemplate.code === code &&
        (memberId === undefined || r.memberId === memberId) &&
        (eventId === undefined || r.eventId === eventId),
    );
    if (found.length === 0) throw new Error(`示範案件找不到步驟 ${code} 的待辦`);
    return found;
  };
  const act = async (rows: Row[], action: MobilityTaskActionInput['action'], reason?: string) => {
    for (const r of rows) {
      await applyTaskAction(prisma, mob, r.id, { action, ...(reason ? { reason } : {}) });
    }
  };

  // 證明文件：佔位用的 PDF。路徑規則與 API 相同（相對路徑以 apps/api 為基準）
  const uploadRoot = process.env.UPLOAD_DIR ?? '/app/uploads';
  const evidenceDir = join(
    isAbsolute(uploadRoot) ? uploadRoot : join(__dirname, '..', uploadRoot),
    'mobility',
  );
  mkdirSync(evidenceDir, { recursive: true });
  const attachEvidence = async (rows: Row[], fileName: string) => {
    for (const r of rows) {
      const storedName = randomUUID();
      writeFileSync(join(evidenceDir, storedName), DEMO_PDF);
      await prisma.mobilityEvidence.create({
        data: {
          taskId: r.id,
          fileName,
          storedName,
          mimeType: 'application/pdf',
          sizeBytes: DEMO_PDF.length,
          uploadedById: mob.userId,
        },
      });
    }
  };

  // 3. 熊本：攜配偶與子女，20 天前抵達
  const seedKumamoto = async () => {
    const kumamoto = await createCase(prisma, mob, {
      assigneeId: engineer,
      originCountry: 'TW',
      hostCountry: 'JP',
      cohort: '2026 熊本第一梯（示範）',
    });
    const self = (
      await prisma.mobilityCaseMember.findFirstOrThrow({
        where: { caseId: kumamoto.id, relation: 'self' },
      })
    ).id;
    const spouse = (
      await addMember(prisma, mob, kumamoto.id, { relation: 'spouse', name: '示範-配偶' })
    ).id;
    const child = (
      await addMember(prisma, mob, kumamoto.id, { relation: 'child', name: '示範-子女' })
    ).id;
    const family = [self, spouse, child];

    await createEvent(prisma, mob, kumamoto.id, {
      type: 'arrival',
      occurredOn: day(-20),
      occurredTime: '15:40',
      memberIds: family,
    });
    let rows = await tasksOf(kumamoto.id);
    await attachEvidence(pick(rows, 'pre.coe'), 'COE 影本（示範）.pdf');
    await act(pick(rows, 'pre.coe'), 'complete');
    await attachEvidence(pick(rows, 'pre.visa'), '簽證頁影本（示範）.pdf');
    await act(pick(rows, 'pre.visa'), 'complete');
    await act(pick(rows, 'pre.license_translation'), 'complete');
    await attachEvidence(pick(rows, 'arr.address'), '住民票（示範）.pdf');
    await act(pick(rows, 'arr.address'), 'complete');
    await act(pick(rows, 'arr.social_insurance'), 'complete');
    await act(pick(rows, 'arr.dependant_insurance', spouse), 'complete');
    // 子女的被扶養者申報（5 天）留著不處理：唯一的逾期待辦
    await act(pick(rows, 'arr.employment_report'), 'complete');
    await act(pick(rows, 'arr.child_allowance'), 'complete');
    await act(pick(rows, 'arr.school', child), 'block', '等待教育委員會回覆學區分配');
    // 薪資帳戶（21 天）明天到期：進行中且即將到期，通知會寄出提醒
    await act(pick(rows, 'arr.bank', self), 'start');

    // 第一次搬家（臨時住所 → 租屋）：只辦完轉出與轉入申報，兒童津貼與向公司申報還沒辦
    const firstMove = await createEvent(prisma, mob, kumamoto.id, {
      type: 'address_change',
      occurredOn: day(-14),
      occurredTime: null,
      memberIds: family,
    });
    rows = await tasksOf(kumamoto.id);
    await act(pick(rows, 'addr.moveout', null, firstMove.id), 'complete');
    await attachEvidence(pick(rows, 'addr.notice', null, firstMove.id), '住民票（示範）.pdf');
    await act(pick(rows, 'addr.notice', null, firstMove.id), 'complete');

    // 第二次搬家：第一次搬家尚未完成的待辦被取代。轉出申報以搬家當日為期限，已辦完
    const secondMove = await createEvent(prisma, mob, kumamoto.id, {
      type: 'address_change',
      occurredOn: day(-3),
      occurredTime: null,
      memberIds: family,
    });
    rows = await tasksOf(kumamoto.id);
    await act(pick(rows, 'addr.moveout', null, secondMove.id), 'complete');
  };

  // 4. 印度：35 天後抵達，只有本人。抵達前 30 天的簽證在 5 天後到期（即將到期）
  const seedIndia = async () => {
    const india = await createCase(prisma, mob, {
      assigneeId: sales,
      originCountry: 'TW',
      hostCountry: 'IN',
      cohort: '2027 清奈駐點（示範）',
    });
    const indiaSelf = (
      await prisma.mobilityCaseMember.findFirstOrThrow({
        where: { caseId: india.id, relation: 'self' },
      })
    ).id;
    await createEvent(prisma, mob, india.id, {
      type: 'arrival',
      occurredOn: day(35),
      occurredTime: '23:30',
      memberIds: [indiaSelf],
    });
  };

  for (const [label, assigneeId, seed] of [
    ['熊本攜眷（逾期、卡關、已被取代）', engineer, seedKumamoto],
    ['印度駐點（抵達前）', sales, seedIndia],
  ] as const) {
    if (await hasCase(assigneeId)) {
      console.log(`  外派案件：${label}已存在，略過`);
    } else {
      await seed();
      console.log(`  外派案件：${label}`);
    }
  }
}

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
  await seedAttendanceHistory();
  await seedPendingRequests(userIds);
  await seedShiftScheduling(userIds);
  await seedMobility(userIds);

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
