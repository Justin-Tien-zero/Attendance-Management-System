import {
  AttendanceStatus,
  UserStatus,
  type AnomalyQuery,
  type AnomalyRow,
  type AttendanceSummary,
  type BalanceOverviewQuery,
  type BalanceOverviewRow,
  type DepartmentReportQuery,
} from '@ams/shared';
import type { PrismaClient } from '@prisma/client';
import {
  addDays,
  businessDateToString,
  fromBusinessDate,
  toBusinessDate,
} from '../../lib/datetime';
import { availableMinutes } from '../balance/balance.service';
import { getVisibleUserIds, type Actor } from '../users/visibility.service';
import { buildMonthlyReport } from './monthly.service';

/** 可視範圍內的使用者清單（可再依部門與狀態篩選）。 */
async function visibleUsers(
  prisma: PrismaClient,
  actor: Actor,
  filter: { departmentId?: string; includeInactive?: boolean },
) {
  const visible = await getVisibleUserIds(prisma, actor);
  return prisma.user.findMany({
    where: {
      ...(visible ? { id: { in: visible } } : {}),
      ...(filter.departmentId ? { departmentId: filter.departmentId } : {}),
      ...(filter.includeInactive ? {} : { status: UserStatus.ACTIVE }),
    },
    orderBy: { employeeNo: 'asc' },
    select: { id: true },
  });
}

/** 部門月度報表：每位使用者一列摘要。 */
export async function buildDepartmentReport(
  prisma: PrismaClient,
  actor: Actor,
  q: DepartmentReportQuery,
): Promise<AttendanceSummary[]> {
  const users = await visibleUsers(prisma, actor, q);
  const rows: AttendanceSummary[] = [];
  for (const u of users) {
    rows.push((await buildMonthlyReport(prisma, u.id, q.year, q.month)).summary);
  }

  const dir = q.sortOrder === 'desc' ? -1 : 1;
  rows.sort((a, b) => {
    const av = a[q.sortBy];
    const bv = b[q.sortBy];
    if (typeof av === 'string' && typeof bv === 'string') return av.localeCompare(bv) * dir;
    return ((av as number) - (bv as number)) * dir;
  });
  return rows;
}

/** 異常出勤清單：遲到、早退、缺卡與推導的缺勤。 */
export async function listAnomalies(
  prisma: PrismaClient,
  actor: Actor,
  q: AnomalyQuery,
): Promise<AnomalyRow[]> {
  const users = q.userId
    ? [{ id: q.userId }]
    : await visibleUsers(prisma, actor, {
        ...(q.departmentId ? { departmentId: q.departmentId } : {}),
      });
  const wanted = new Set(q.types ?? ['late', 'early_leave', 'missing_punch', 'absent']);
  const rows: AnomalyRow[] = [];

  // 以月為單位重用月報的推導，再裁切到查詢區間
  const months = new Set<string>();
  for (let d = q.from; d <= q.to; d = addDays(d, 1)) months.add(d.slice(0, 7));

  for (const u of users) {
    for (const ym of months) {
      const [y, m] = ym.split('-').map(Number) as [number, number];
      const report = await buildMonthlyReport(prisma, u.id, y, m);
      for (const day of report.days) {
        if (day.date < q.from || day.date > q.to) continue;
        const type = anomalyTypeOf(day.status);
        if (!type || !wanted.has(type)) continue;
        rows.push({
          date: day.date,
          userId: u.id,
          userName: report.summary.userName,
          employeeNo: report.summary.employeeNo,
          departmentName: report.summary.departmentName,
          type,
          clockInAt: day.clockInAt,
          clockOutAt: day.clockOutAt,
          deviationMinutes: null,
        });
      }
    }
  }
  return rows.sort(
    (a, b) => a.date.localeCompare(b.date) || a.employeeNo.localeCompare(b.employeeNo),
  );
}

function anomalyTypeOf(status: string): AnomalyRow['type'] | null {
  switch (status) {
    case AttendanceStatus.LATE:
      return 'late';
    case AttendanceStatus.EARLY_LEAVE:
      return 'early_leave';
    case AttendanceStatus.LATE_AND_EARLY_LEAVE:
      return 'late';
    case AttendanceStatus.MISSING_PUNCH:
      return 'missing_punch';
    case 'absent':
      return 'absent';
    default:
      return null;
  }
}

/** 假別額度總覽：每位使用者每種假別一列。 */
export async function buildBalanceOverview(
  prisma: PrismaClient,
  actor: Actor,
  q: BalanceOverviewQuery,
  now: Date = new Date(),
): Promise<BalanceOverviewRow[]> {
  const users = await visibleUsers(prisma, actor, q);
  const today = toBusinessDate(now);
  const horizon = q.expiringWithinDays ? addDays(today, q.expiringWithinDays) : null;

  const balances = await prisma.leaveBalance.findMany({
    where: {
      userId: { in: users.map((u) => u.id) },
      isForfeited: false,
      expiresAt: { gte: fromBusinessDate(today) },
      ...(q.leaveTypeId ? { leaveTypeId: q.leaveTypeId } : {}),
    },
    include: {
      user: { select: { name: true, employeeNo: true, department: { select: { name: true } } } },
      leaveType: { select: { code: true } },
    },
    orderBy: [{ userId: 'asc' }, { leaveTypeId: 'asc' }, { expiresAt: 'asc' }],
  });

  const rows = new Map<string, BalanceOverviewRow>();
  for (const b of balances) {
    const key = b.userId + ':' + b.leaveTypeId;
    const row = rows.get(key) ?? {
      userId: b.userId,
      userName: b.user.name,
      employeeNo: b.user.employeeNo,
      departmentName: b.user.department?.name ?? null,
      leaveTypeCode: b.leaveType.code,
      grantedMinutes: 0,
      usedMinutes: 0,
      availableMinutes: 0,
      expiringMinutes: 0,
      nextExpiryAt: null,
    };
    const avail = availableMinutes(b);
    const expiresAt = businessDateToString(b.expiresAt);
    row.grantedMinutes += b.grantedMinutes;
    row.usedMinutes += b.usedMinutes;
    row.availableMinutes += avail;
    if (horizon && expiresAt <= horizon) row.expiringMinutes += avail;
    if (avail > 0 && row.nextExpiryAt === null) row.nextExpiryAt = expiresAt;
    rows.set(key, row);
  }

  let result = [...rows.values()];
  if (horizon) result = result.filter((r) => r.expiringMinutes > 0);
  return result;
}
