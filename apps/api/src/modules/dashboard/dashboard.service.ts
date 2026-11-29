import {
  DASHBOARD_MAX_RANGE_DAYS,
  DashboardDimension,
  type DashboardInterval,
  ErrorCode,
  exceedsMaxRange,
  Gender,
  UNASSIGNED_GROUP_KEY,
  type AttendanceGroup,
  type AttendanceResponse,
  type CompositionSlice,
  type DashboardDailyRow,
  type DailyAttendanceResponse,
  type DashboardPeriod,
  type HeadcountPoint,
  type WorkforceResponse,
  type WorkforceSummary,
} from '@ams/shared';
import type { PrismaClient } from '@prisma/client';
import { AppError } from '../../lib/app-error';
import { businessDateToString, datesBetween, diffDays, toBusinessDate } from '../../lib/datetime';
import { isAbsentDay } from '../attendance/absence';
import { effectiveWindow, scheduledWindow } from '../attendance/status';
import { getHolidayMap } from '../calendar/calendar.service';
import {
  effectiveScheduleOf,
  resolveWorkingDay,
  type HolidaySpec,
  type ScheduleIdentity,
  type ScheduleSpec,
} from '../calendar/workday';
import { getVisibleUserIds, type Actor } from '../users/visibility.service';
import {
  attritionRate,
  avgTenureMonths,
  endOfMonth,
  headcountOn,
  isEmployedOn,
  leftDuring,
  trendCheckpoints,
  type EmploymentSpan,
} from './headcount';

/**
 * 人力與出勤儀表板。
 *
 * 兩個不可違反的規則：
 *   1. 查詢次數固定。資料一次撈齊後在記憶體逐日推導，不隨使用者數或天數增加；
 *      逐使用者呼叫 getWorkingDays() 會造成 N+1，數百人的組織就跑不動。
 *   2. 缺勤判定共用 attendance/absence.ts 的純函式。月報與這裡必須對得上帳，
 *      各自複製一份遲早會分岔。
 *
 * 每一天都以「該日適用的班表」（含調班）判定，依班別分組也依當日的實際班別：
 * 分組單位是「人 × 日」，同一人上過兩種班就同時計入兩個班別。
 */

/** 儀表板的資料載入結果。一次撈齊，之後全部在記憶體處理。 */
interface DashboardData {
  users: DashboardUser[];
  schedules: Map<string, ScheduleSpec & ScheduleIdentity>;
  /** userId -> 業務日期 -> 調班指定的班表 id。沒有調班的日子不在其中 */
  assignments: Map<string, Map<string, string>>;
  holidays: Map<string, HolidaySpec>;
  /** userId -> 有打卡紀錄的業務日期 */
  recordDates: Map<string, Set<string>>;
  /** userId -> 已核准的假單區間 */
  leaves: Map<string, { startAt: Date; endAt: Date }[]>;
  departments: Map<string, string>;
}

interface DashboardUser {
  id: string;
  hireDate: string;
  terminationDate: string | null;
  departmentId: string | null;
  workScheduleId: string;
  gender: string;
}

/**
 * 解析期間。
 *
 * 未指定時以當月為預設；超過上限一律拒絕，因為這頁沒有快取可以兜底，
 * 逐日矩陣是「使用者數 × 天數」，選取數年會讓記憶體與運算時間失控。
 */
export function resolvePeriod(
  from: string | undefined,
  to: string | undefined,
  now: Date = new Date(),
  maxDays: number = DASHBOARD_MAX_RANGE_DAYS,
): DashboardPeriod {
  const today = toBusinessDate(now);
  const resolvedFrom = from ?? today.slice(0, 7) + '-01';
  const resolvedTo = to ?? endOfMonth(today);

  if (resolvedTo < resolvedFrom) {
    throw new AppError(ErrorCode.INVALID_TIME_RANGE, {
      params: { from: resolvedFrom, to: resolvedTo },
    });
  }

  const days = diffDays(resolvedFrom, resolvedTo) + 1;
  if (exceedsMaxRange(resolvedFrom, resolvedTo, maxDays)) {
    throw new AppError(ErrorCode.DATE_RANGE_TOO_LONG, {
      params: { days, maxDays },
    });
  }

  return {
    from: resolvedFrom,
    to: resolvedTo,
    // 未來的工作日不會被判定為缺勤，計入分母會讓出勤率被灌水
    attendanceThrough: resolvedTo < today ? resolvedTo : today,
  };
}

/**
 * 儀表板的可視範圍。
 *
 * 管理者不設限；主管限其管理鏈下層。既非管理者也無下屬者只看得到自己，
 * 這種人不該進得了這一頁，因此在路由層就會被擋下。
 */
export async function loadDashboardData(
  prisma: PrismaClient,
  actor: Actor,
  period: DashboardPeriod,
): Promise<DashboardData> {
  const visibleIds = await getVisibleUserIds(prisma, actor);

  // 固定六次查詢，與使用者數和天數無關
  const [users, schedules, holidays, records, leaves, assignments] = await Promise.all([
    prisma.user.findMany({
      where: visibleIds === null ? {} : { id: { in: visibleIds } },
      select: {
        id: true,
        hireDate: true,
        terminationDate: true,
        departmentId: true,
        workScheduleId: true,
        gender: true,
        department: { select: { id: true, name: true } },
      },
    }),
    prisma.workSchedule.findMany(),
    getHolidayMap(prisma, period.from, period.to),
    prisma.attendanceRecord.findMany({
      where: {
        ...(visibleIds === null ? {} : { userId: { in: visibleIds } }),
        workDate: {
          gte: new Date(period.from + 'T00:00:00.000Z'),
          lte: new Date(period.to + 'T00:00:00.000Z'),
        },
      },
      select: { userId: true, workDate: true },
    }),
    prisma.leaveRequest.findMany({
      where: {
        ...(visibleIds === null ? {} : { userId: { in: visibleIds } }),
        status: 'approved',
        startAt: { lte: new Date(period.to + 'T23:59:59.999Z') },
        endAt: { gte: new Date(period.from + 'T00:00:00.000Z') },
      },
      select: { userId: true, startAt: true, endAt: true },
    }),
    prisma.dailyShiftAssignment.findMany({
      where: {
        ...(visibleIds === null ? {} : { userId: { in: visibleIds } }),
        workDate: {
          gte: new Date(period.from + 'T00:00:00.000Z'),
          lte: new Date(period.to + 'T00:00:00.000Z'),
        },
      },
      select: { userId: true, workDate: true, workScheduleId: true },
    }),
  ]);

  const assignmentMap = new Map<string, Map<string, string>>();
  for (const a of assignments) {
    const byDate = assignmentMap.get(a.userId) ?? new Map<string, string>();
    byDate.set(businessDateToString(a.workDate), a.workScheduleId);
    assignmentMap.set(a.userId, byDate);
  }

  const recordDates = new Map<string, Set<string>>();
  for (const r of records) {
    const set = recordDates.get(r.userId) ?? new Set<string>();
    set.add(businessDateToString(r.workDate));
    recordDates.set(r.userId, set);
  }

  const leaveMap = new Map<string, { startAt: Date; endAt: Date }[]>();
  for (const l of leaves) {
    const list = leaveMap.get(l.userId) ?? [];
    list.push({ startAt: l.startAt, endAt: l.endAt });
    leaveMap.set(l.userId, list);
  }

  const departments = new Map<string, string>();
  for (const u of users) {
    if (u.department) departments.set(u.department.id, u.department.name);
  }

  return {
    users: users.map((u) => ({
      id: u.id,
      hireDate: businessDateToString(u.hireDate),
      terminationDate: u.terminationDate ? businessDateToString(u.terminationDate) : null,
      departmentId: u.departmentId,
      workScheduleId: u.workScheduleId,
      gender: u.gender,
    })),
    schedules: new Map(schedules.map((s) => [s.id, s])),
    assignments: assignmentMap,
    holidays,
    recordDates,
    leaves: leaveMap,
    departments,
  };
}

const spanOf = (u: DashboardUser): EmploymentSpan => ({
  hireDate: u.hireDate,
  terminationDate: u.terminationDate,
});

/**
 * 只載入人力指標需要的東西：使用者。
 *
 * 不走 loadDashboardData——它會連出勤紀錄、行事曆與假單一起撈進記憶體，
 * 而人力指標一列都不會用到。期間拉到數年時那是十幾萬列白撈的資料，
 * 也正是期間上限原本要防的事（只是換成另一條路徑）。
 */
export async function loadWorkforceUsers(
  prisma: PrismaClient,
  actor: Actor,
): Promise<DashboardUser[]> {
  const visibleIds = await getVisibleUserIds(prisma, actor);
  const users = await prisma.user.findMany({
    where: visibleIds === null ? {} : { id: { in: visibleIds } },
    select: {
      id: true,
      hireDate: true,
      terminationDate: true,
      departmentId: true,
      workScheduleId: true,
      gender: true,
      department: { select: { id: true, name: true } },
    },
  });
  return users.map((u) => ({
    id: u.id,
    hireDate: businessDateToString(u.hireDate),
    terminationDate: u.terminationDate ? businessDateToString(u.terminationDate) : null,
    departmentId: u.departmentId,
    workScheduleId: u.workScheduleId,
    gender: u.gender,
  }));
}

/**
 * 人力指標、人數趨勢與組成分佈。
 *
 * 只收使用者而非整包 DashboardData：簽名寫明它不需要出勤資料，
 * 下一個人就不會為了呼叫它而去載入一整段期間的逐日資料。
 */
export function buildWorkforce(
  users: DashboardUser[],
  period: DashboardPeriod,
  interval: DashboardInterval,
): Omit<WorkforceResponse, 'period'> {
  const spans = users.map(spanOf);
  const headcountAtStart = headcountOn(spans, period.from);
  const totalEmployees = headcountOn(spans, period.to);
  const employeesLeft = leftDuring(spans, period.from, period.to);

  const summary: WorkforceSummary = {
    totalEmployees,
    headcountAtStart,
    employeesLeft,
    attritionRate: attritionRate(employeesLeft, headcountAtStart, totalEmployees),
    avgTenureMonths: avgTenureMonths(spans, period.to),
  };

  const headcountTrend: HeadcountPoint[] = trendCheckpoints(period.from, period.to, interval).map(
    (p) => ({ label: p.label, asOf: p.asOf, headcount: headcountOn(spans, p.asOf) }),
  );

  // 組成分佈一律以期末在職者為母體，與 Total Employees 同一個數字
  const active = users.filter((u) => isEmployedOn(spanOf(u), period.to));

  return {
    summary,
    interval,
    headcountTrend,
    genderComposition: composition(
      active,
      (u) => u.gender || Gender.UNDISCLOSED,
      Object.values(Gender),
    ),
    departmentComposition: composition(active, (u) => u.departmentId ?? UNASSIGNED_GROUP_KEY),
  };
}

/**
 * 組成分佈。
 *
 * 百分比一律以母體總數為分母，未揭露與未指派各自成項而非自母體剔除——
 * 剔除會讓各項加總不為 100%，也看不出資料完整度。
 */
function composition<T>(
  items: readonly T[],
  keyOf: (item: T) => string,
  presetKeys: readonly string[] = [],
): CompositionSlice[] {
  const counts = new Map<string, number>();
  for (const key of presetKeys) counts.set(key, 0);
  for (const item of items) {
    const key = keyOf(item);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  const total = items.length;
  const slices = [...counts.entries()]
    .filter(([, count]) => count > 0 || presetKeys.length === 0)
    .map(([key, count]) => ({
      key,
      count,
      percentage: total === 0 ? 0 : Math.round((count / total) * 1000) / 10,
    }));

  return reconcilePercentages(slices, total);
}

/**
 * 逐項四捨五入後的加總可能是 99.9 或 100.1，把誤差補回最大的一項。
 * 規格要求各項加總為 100%，使用者也會自己把數字加起來核對。
 */
function reconcilePercentages(slices: CompositionSlice[], total: number): CompositionSlice[] {
  if (total === 0 || slices.length === 0) return slices;
  const sum = slices.reduce((acc, s) => acc + s.percentage, 0);
  const drift = Math.round((100 - sum) * 10) / 10;
  if (drift === 0) return slices;

  const largest = slices.reduce((a, b) => (b.count > a.count ? b : a));
  largest.percentage = Math.round((largest.percentage + drift) * 10) / 10;
  return slices;
}

/** 一個分組的累加器。 */
interface Bucket {
  key: string;
  label: string;
  expectedDays: number;
  absentDays: number;
  members: Set<string>;
}

const newBucket = (key: string, label: string): Bucket => ({
  key,
  label,
  expectedDays: 0,
  absentDays: 0,
  members: new Set(),
});

const toGroup = (b: Bucket): AttendanceGroup => ({
  key: b.key,
  label: b.label,
  expectedDays: b.expectedDays,
  absentDays: b.absentDays,
  attendedDays: b.expectedDays - b.absentDays,
  rate: rateOf(b.expectedDays, b.absentDays),
  headcount: b.members.size,
});

/** 出勤率 = (應出勤日 − 曠職日) ÷ 應出勤日。分母為 0 時不適用。 */
function rateOf(expectedDays: number, absentDays: number): number | null {
  if (expectedDays === 0) return null;
  return Math.round(((expectedDays - absentDays) / expectedDays) * 1000) / 10;
}

/**
 * 逐使用者、逐日推導出勤，同時累加到整體、部門與班別三組桶子。
 *
 * 單趟走完所有日期，三種分組共用同一次迭代。
 */
export function buildAttendance(
  data: DashboardData,
  period: DashboardPeriod,
  now: Date = new Date(),
): Omit<AttendanceResponse, 'period'> {
  const today = toBusinessDate(now);
  const overall = newBucket('overall', 'Overall');
  const byDepartment = new Map<string, Bucket>();
  const byShift = new Map<string, Bucket>();

  walkAttendance(data, period, today, (user, _date, isAbsent, shiftCode) => {
    const deptKey = user.departmentId ?? UNASSIGNED_GROUP_KEY;
    const deptLabel = user.departmentId
      ? (data.departments.get(user.departmentId) ?? UNASSIGNED_GROUP_KEY)
      : UNASSIGNED_GROUP_KEY;
    // 依當日實際適用的班別分組，調班日歸入被指定的班別
    const shiftKey = shiftCode ?? UNASSIGNED_GROUP_KEY;

    for (const [map, key, label] of [
      [byDepartment, deptKey, deptLabel],
      [byShift, shiftKey, shiftKey],
    ] as const) {
      const bucket = map.get(key) ?? newBucket(key, label);
      bucket.expectedDays += 1;
      if (isAbsent) bucket.absentDays += 1;
      bucket.members.add(user.id);
      map.set(key, bucket);
    }

    overall.expectedDays += 1;
    if (isAbsent) overall.absentDays += 1;
    overall.members.add(user.id);
  });

  const sortByLabel = (a: AttendanceGroup, b: AttendanceGroup) => a.label.localeCompare(b.label);

  return {
    overall: toGroup(overall),
    byDepartment: [...byDepartment.values()].map(toGroup).sort(sortByLabel),
    byShift: [...byShift.values()].map(toGroup).sort(sortByLabel),
  };
}

/** 出勤率的每日明細，可限定單一部門或單一班別。 */
export function buildDailyAttendance(
  data: DashboardData,
  period: DashboardPeriod,
  dimension: DashboardDimension,
  groupKey: string | null,
  now: Date = new Date(),
): Omit<DailyAttendanceResponse, 'period'> {
  const today = toBusinessDate(now);
  const perDate = new Map<string, { expected: number; absent: number }>();

  walkAttendance(data, period, today, (user, date, isAbsent, shiftCode) => {
    if (groupKey !== null && keyOf(user, dimension, shiftCode) !== groupKey) return;
    const cell = perDate.get(date) ?? { expected: 0, absent: 0 };
    cell.expected += 1;
    if (isAbsent) cell.absent += 1;
    perDate.set(date, cell);
  });

  const rows: DashboardDailyRow[] = [...perDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, cell]) => ({
      date,
      expectedHeadcount: cell.expected,
      attendedHeadcount: cell.expected - cell.absent,
      absentHeadcount: cell.absent,
      rate: rateOf(cell.expected, cell.absent),
    }));

  const expectedDays = rows.reduce((sum, r) => sum + r.expectedHeadcount, 0);
  const absentDays = rows.reduce((sum, r) => sum + r.absentHeadcount, 0);

  return {
    dimension,
    groupKey,
    rows,
    totals: {
      expectedDays,
      attendedDays: expectedDays - absentDays,
      absentDays,
      rate: rateOf(expectedDays, absentDays),
    },
  };
}

/** 某一格（人 × 日）在指定維度下的分組鍵。班別維度取當日實際適用的班別。 */
function keyOf(
  user: DashboardUser,
  dimension: DashboardDimension,
  shiftCode: string | null,
): string {
  if (dimension === DashboardDimension.DEPARTMENT) {
    return user.departmentId ?? UNASSIGNED_GROUP_KEY;
  }
  return shiftCode ?? UNASSIGNED_GROUP_KEY;
}

/**
 * 逐使用者 × 逐日走訪應出勤的日子，對每一格呼叫一次 visit，並帶出該日實際適用的班別代碼。
 *
 * 只走到 attendanceThrough 為止，且只計入使用者在職的日子：
 * 到職前與離職後的日期不屬於該人的應出勤日。
 */
function walkAttendance(
  data: DashboardData,
  period: DashboardPeriod,
  today: string,
  visit: (user: DashboardUser, date: string, isAbsent: boolean, shiftCode: string | null) => void,
): void {
  const dates = datesBetween(period.from, period.attendanceThrough);

  for (const user of data.users) {
    const base = data.schedules.get(user.workScheduleId);
    if (!base) continue;
    const userAssignments = data.assignments.get(user.id);

    const span = spanOf(user);
    const userRecords = data.recordDates.get(user.id);
    const userLeaves = data.leaves.get(user.id) ?? [];

    for (const date of dates) {
      if (!isEmployedOn(span, date)) continue;

      const assignedId = userAssignments?.get(date);
      const schedule = effectiveScheduleOf(
        base,
        assignedId ? (data.schedules.get(assignedId) ?? null) : null,
      );
      const info = resolveWorkingDay(date, schedule, data.holidays.get(date) ?? null);
      if (!info.isWorkingDay) continue;

      const hasRecord = userRecords?.has(date) ?? false;
      const window = scheduledWindow(date, schedule);
      const dayLeaves = userLeaves.filter((l) => l.startAt < window.end && l.endAt > window.start);
      const { fullyOnLeave } = effectiveWindow(window, dayLeaves);

      visit(
        user,
        date,
        isAbsentDay({ date, today, isWorkingDay: true, hasRecord, fullyOnLeave }),
        schedule.code,
      );
    }
  }
}

/** 使用者是否有資格檢視儀表板：管理者或至少有一名下屬的主管。 */
export async function canViewDashboard(prisma: PrismaClient, actor: Actor): Promise<boolean> {
  const visibleIds = await getVisibleUserIds(prisma, actor);
  // null 代表管理者不設限；主管的清單含自己，因此超過一人才表示有下屬
  return visibleIds === null || visibleIds.length > 1;
}

export type { DashboardData };
