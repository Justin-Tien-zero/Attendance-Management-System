import {
  AuditAction,
  ErrorCode,
  exceedsMaxRange,
  inclusiveDayCount,
  minutesToTime,
  RequestStatus,
  RequestType,
  SHIFT_ROSTER_MAX_DAYS,
  ShiftLockReason,
  UserStatus,
  type AssignShiftsInput,
  type AssignShiftsResult,
  type ShiftRosterQuery,
  type ShiftRosterResponse,
} from '@ams/shared';
import type { Prisma, PrismaClient } from '@prisma/client';
import { AppError } from '../../lib/app-error';
import {
  addDays,
  businessDateToString,
  datesBetween,
  fromBusinessDate,
  toBusinessDate,
} from '../../lib/datetime';
import type { PrismaTransaction } from '../../lib/prisma';
import { recalculateStatus } from '../attendance/attendance.service';
import { scheduledWindow } from '../attendance/status';
import { getHolidayMap, scheduleSpecOf } from '../calendar/calendar.service';
import {
  effectiveScheduleOf,
  resolveWorkingDay,
  type EffectiveSchedule,
  type HolidaySpec,
  type ScheduleIdentity,
  type ScheduleSpec,
} from '../calendar/workday';
import type { Actor } from '../users/visibility.service';
import { assertCanAssignShifts, assertCanViewRoster } from './permission';
import { findTransitionViolation, transitionKey, type DayShift } from './transition';

type Db = PrismaClient | PrismaTransaction;
type Schedule = ScheduleSpec & ScheduleIdentity;

/**
 * 逐日調班與排班表。
 *
 * 調班與排班表共用同一份「情境」：一次撈齊區間內的班表、調班、行事曆、
 * 今日打卡與既有單據，之後在記憶體逐格判定。查詢數固定，不隨人數或天數增加。
 */

interface ShiftContext {
  today: string;
  from: string;
  to: string;
  schedules: Map<string, Schedule>;
  users: Map<string, { id: string; name: string; employeeNo: string; baseScheduleId: string }>;
  /** userId -> 業務日期 -> 調班指定的班表 id */
  assignments: Map<string, Map<string, string>>;
  holidays: Map<string, HolidaySpec>;
  /** 今天已上班打卡者；有紀錄但沒有上班時間者不算 */
  clockedInToday: Set<string>;
  /** userId -> 待簽或已核准的請假時段 */
  leaves: Map<string, { id: string; startAt: Date; endAt: Date }[]>;
  /** `${userId}|${date}` -> 待簽或已核准的加班單 id */
  overtimes: Map<string, string>;
  /** `${userId}|${date}` -> 待簽核的補卡申請 id */
  missingPunches: Map<string, string>;
  /** 換班銜接禁止組合 */
  forbidden: Set<string>;
  forbiddenPairs: { fromScheduleId: string; toScheduleId: string }[];
}

const dayKey = (userId: string, date: string) => `${userId}|${date}`;

const ACTIVE_REQUEST = [RequestStatus.PENDING, RequestStatus.APPROVED];

async function loadShiftContext(
  db: Db,
  userWhere: Prisma.UserWhereInput,
  from: string,
  to: string,
  now: Date,
): Promise<ShiftContext> {
  const today = toBusinessDate(now);
  const users = await db.user.findMany({
    where: userWhere,
    select: { id: true, name: true, employeeNo: true, workScheduleId: true },
    orderBy: { employeeNo: 'asc' },
  });
  const userIds = users.map((u) => u.id);
  const dateRange = { gte: fromBusinessDate(from), lte: fromBusinessDate(to) };

  const [schedules, assignments, holidays, todayRecords, leaves, overtimes, punches, rules] =
    await Promise.all([
      // 班表數量很少，整表撈回以便驗證調班指定的班表是否存在
      db.workSchedule.findMany({ orderBy: { code: 'asc' } }),
      db.dailyShiftAssignment.findMany({
        where: { userId: { in: userIds }, workDate: dateRange },
        select: { userId: true, workDate: true, workScheduleId: true },
      }),
      getHolidayMap(db, from, to),
      today >= from && today <= to
        ? db.attendanceRecord.findMany({
            where: { userId: { in: userIds }, workDate: fromBusinessDate(today) },
            select: { userId: true, clockInAt: true },
          })
        : Promise.resolve([]),
      // 跨日班的時段延伸到隔日，查詢範圍往後多看一天
      db.leaveRequest.findMany({
        where: {
          userId: { in: userIds },
          status: { in: ACTIVE_REQUEST },
          startAt: { lt: fromBusinessDate(addDays(to, 2)) },
          endAt: { gt: fromBusinessDate(addDays(from, -1)) },
        },
        select: { id: true, userId: true, startAt: true, endAt: true },
      }),
      db.overtimeRequest.findMany({
        where: { userId: { in: userIds }, status: { in: ACTIVE_REQUEST }, workDate: dateRange },
        select: { id: true, userId: true, workDate: true },
      }),
      db.missingPunchRequest.findMany({
        where: { userId: { in: userIds }, status: RequestStatus.PENDING, workDate: dateRange },
        select: { id: true, userId: true, workDate: true },
      }),
      db.shiftTransitionRule.findMany({ select: { fromScheduleId: true, toScheduleId: true } }),
    ]);

  const assignmentMap = new Map<string, Map<string, string>>();
  for (const a of assignments) {
    const byDate = assignmentMap.get(a.userId) ?? new Map<string, string>();
    byDate.set(businessDateToString(a.workDate), a.workScheduleId);
    assignmentMap.set(a.userId, byDate);
  }

  const leaveMap = new Map<string, { id: string; startAt: Date; endAt: Date }[]>();
  for (const l of leaves) {
    const list = leaveMap.get(l.userId) ?? [];
    list.push({ id: l.id, startAt: l.startAt, endAt: l.endAt });
    leaveMap.set(l.userId, list);
  }

  return {
    today,
    from,
    to,
    schedules: new Map(schedules.map((s) => [s.id, scheduleSpecOf(s)])),
    users: new Map(
      users.map((u) => [
        u.id,
        { id: u.id, name: u.name, employeeNo: u.employeeNo, baseScheduleId: u.workScheduleId },
      ]),
    ),
    assignments: assignmentMap,
    holidays,
    clockedInToday: new Set(todayRecords.filter((r) => r.clockInAt).map((r) => r.userId)),
    leaves: leaveMap,
    overtimes: new Map(
      overtimes.map((o) => [dayKey(o.userId, businessDateToString(o.workDate)), o.id]),
    ),
    missingPunches: new Map(
      punches.map((p) => [dayKey(p.userId, businessDateToString(p.workDate)), p.id]),
    ),
    forbidden: new Set(rules.map((r) => transitionKey(r.fromScheduleId, r.toScheduleId))),
    forbiddenPairs: rules,
  };
}

function baseScheduleOf(ctx: ShiftContext, userId: string): Schedule {
  const user = ctx.users.get(userId);
  const base = user ? ctx.schedules.get(user.baseScheduleId) : undefined;
  if (!base) throw new AppError(ErrorCode.NOT_FOUND, { params: { resource: 'work_schedule' } });
  return base;
}

/** 依給定的調班對照（可為已套用本次批次者）取某人某日適用的班表。 */
function effectiveOn(
  ctx: ShiftContext,
  userId: string,
  date: string,
  assignments: Map<string, Map<string, string>> = ctx.assignments,
): EffectiveSchedule {
  const base = baseScheduleOf(ctx, userId);
  const assignedId = assignments.get(userId)?.get(date);
  return effectiveScheduleOf(base, assignedId ? (ctx.schedules.get(assignedId) ?? null) : null);
}

/** 工作日一律依基本班表與行事曆判定，調班不改變這件事。 */
function isWorkingDayOf(ctx: ShiftContext, userId: string, date: string): boolean {
  return resolveWorkingDay(date, baseScheduleOf(ctx, userId), ctx.holidays.get(date) ?? null)
    .isWorkingDay;
}

/** 日期界線：過去的日期、今天已上班打卡者不可調整。 */
function dateLockOf(ctx: ShiftContext, userId: string, date: string): ShiftLockReason | null {
  if (date < ctx.today) return ShiftLockReason.PAST;
  if (date === ctx.today && ctx.clockedInToday.has(userId)) return ShiftLockReason.CLOCKED_IN;
  return null;
}

/**
 * 該日既有的單據。請假以「原班次與新班次時段」的聯集比對：只要和任一個重疊，
 * 改班後單據存下的時間就與該日班次對不上。
 */
function conflictingRequestOf(
  ctx: ShiftContext,
  userId: string,
  date: string,
  schedules: ScheduleSpec[],
): { requestType: RequestType; requestId: string } | null {
  const windows = schedules.map((s) => scheduledWindow(date, s));
  const leave = (ctx.leaves.get(userId) ?? []).find((l) =>
    windows.some((w) => l.startAt < w.end && l.endAt > w.start),
  );
  if (leave) return { requestType: RequestType.LEAVE, requestId: leave.id };

  const overtimeId = ctx.overtimes.get(dayKey(userId, date));
  if (overtimeId) return { requestType: RequestType.OVERTIME, requestId: overtimeId };

  const punchId = ctx.missingPunches.get(dayKey(userId, date));
  if (punchId) return { requestType: RequestType.MISSING_PUNCH, requestId: punchId };

  return null;
}

interface ShiftChange {
  userId: string;
  date: string;
  before: Schedule;
  after: Schedule;
  /** 調整後是否回到基本班表（刪除調班列） */
  revertsToBase: boolean;
}

/**
 * 批次調班。整批為一個單位：任一筆不符規則即整批拒絕，不會部分生效。
 *
 * 流程：權限 → 鎖定目標使用者 → 逐筆檢核日期界線、工作日、既有單據 →
 * 在記憶體套用本批次後檢核換班銜接 → 寫入與稽核。
 */
export async function assignShifts(
  prisma: PrismaClient,
  actor: Actor,
  input: AssignShiftsInput,
  now: Date = new Date(),
): Promise<AssignShiftsResult> {
  const userIds = [...new Set(input.items.map((i) => i.userId))].sort();
  const targets = await assertCanAssignShifts(prisma, actor, userIds);

  const dates = input.items.map((i) => i.date).sort();
  // 前後各多看一天：銜接檢核要比對被調整日的前一日與後一日
  const from = addDays(dates[0]!, -1);
  const to = addDays(dates[dates.length - 1]!, 1);

  return prisma.$transaction(async (tx) => {
    // 逐人取交易層級的 advisory lock（依 id 排序避免死結）：兩位排班者同時調整
    // 同一人相鄰的兩天時，各自讀到的都是對方寫入前的狀態，會各自通過銜接檢核
    for (const userId of userIds) {
      await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${'shift:' + userId}))`;
    }

    const ctx = await loadShiftContext(tx, { id: { in: userIds } }, from, to, now);

    const applied = new Map<string, Map<string, string>>();
    for (const userId of userIds) {
      applied.set(userId, new Map(ctx.assignments.get(userId) ?? []));
    }

    const changes: ShiftChange[] = [];
    for (const item of input.items) {
      const errorParams = {
        userId: item.userId,
        userName: targets.get(item.userId)?.name ?? '',
        date: item.date,
      };

      const lockedReason = dateLockOf(ctx, item.userId, item.date);
      if (lockedReason) {
        throw new AppError(ErrorCode.SHIFT_DATE_LOCKED, {
          params: { ...errorParams, lockedReason },
        });
      }
      if (!isWorkingDayOf(ctx, item.userId, item.date)) {
        throw new AppError(ErrorCode.SHIFT_DATE_NOT_WORKING_DAY, { params: errorParams });
      }

      const base = baseScheduleOf(ctx, item.userId);
      const after = ctx.schedules.get(item.workScheduleId ?? base.id);
      if (!after) {
        throw new AppError(ErrorCode.NOT_FOUND, { params: { resource: 'work_schedule' } });
      }
      const before = ctx.schedules.get(effectiveOn(ctx, item.userId, item.date).id)!;
      // 指定為原本就適用的班別：不算變更，也不留稽核
      if (before.id === after.id) continue;

      const conflict = conflictingRequestOf(ctx, item.userId, item.date, [before, after]);
      if (conflict) {
        throw new AppError(ErrorCode.SHIFT_DATE_HAS_REQUEST, {
          params: { ...errorParams, ...conflict },
        });
      }

      const revertsToBase = after.id === base.id;
      const userMap = applied.get(item.userId)!;
      if (revertsToBase) userMap.delete(item.date);
      else userMap.set(item.date, after.id);
      changes.push({ userId: item.userId, date: item.date, before, after, revertsToBase });
    }

    // 以套用後的結果檢核換班銜接
    const range = datesBetween(from, to);
    for (const userId of userIds) {
      const changedDates = new Set(changes.filter((c) => c.userId === userId).map((c) => c.date));
      if (changedDates.size === 0) continue;

      const days: DayShift[] = range.map((date) => {
        const schedule = effectiveOn(ctx, userId, date, applied);
        return {
          date,
          isWorkingDay: isWorkingDayOf(ctx, userId, date),
          scheduleId: schedule.id,
          code: schedule.code ?? schedule.name,
        };
      });
      const violation = findTransitionViolation(days, ctx.forbidden, changedDates);
      if (violation) {
        throw new AppError(ErrorCode.SHIFT_TRANSITION_FORBIDDEN, {
          params: {
            userId,
            userName: targets.get(userId)?.name ?? '',
            date: violation.date,
            fromCode: violation.fromCode ?? '',
            toCode: violation.toCode ?? '',
          },
        });
      }
    }

    for (const change of changes) {
      const workDate = fromBusinessDate(change.date);
      if (change.revertsToBase) {
        await tx.dailyShiftAssignment.deleteMany({ where: { userId: change.userId, workDate } });
      } else {
        await tx.dailyShiftAssignment.upsert({
          where: { userId_workDate: { userId: change.userId, workDate } },
          create: {
            userId: change.userId,
            workDate,
            workScheduleId: change.after.id,
            assignedById: actor.userId,
          },
          update: { workScheduleId: change.after.id, assignedById: actor.userId },
        });
      }

      await tx.auditLog.create({
        data: {
          actorId: actor.userId,
          action: AuditAction.SHIFT_ASSIGNED,
          entityType: 'user',
          entityId: change.userId,
          before: { date: change.date, scheduleId: change.before.id, code: change.before.code },
          after: { date: change.date, scheduleId: change.after.id, code: change.after.code },
          reason: input.reason ?? null,
        },
      });

      // 今天尚未上班打卡、但已有紀錄（例如補登了下班卡）時，依新班別重判狀態
      if (change.date === ctx.today) await recalculateStatus(tx, change.userId, change.date, now);
    }

    return { changed: changes.length };
  });
}

/**
 * 部門排班表：成員 × 日期的班別與可否調整。
 *
 * 只列在職的直屬成員，與調班權限的範圍一致。
 */
export async function buildRoster(
  prisma: PrismaClient,
  actor: Actor,
  q: ShiftRosterQuery,
  now: Date = new Date(),
): Promise<ShiftRosterResponse> {
  if (exceedsMaxRange(q.from, q.to, SHIFT_ROSTER_MAX_DAYS)) {
    throw new AppError(ErrorCode.DATE_RANGE_TOO_LONG, {
      params: { days: inclusiveDayCount(q.from, q.to), maxDays: SHIFT_ROSTER_MAX_DAYS },
    });
  }
  await assertCanViewRoster(prisma, actor, q.departmentId);

  const ctx = await loadShiftContext(
    prisma,
    { departmentId: q.departmentId, status: UserStatus.ACTIVE },
    q.from,
    q.to,
    now,
  );
  const dates = datesBetween(q.from, q.to);

  const members = [...ctx.users.values()].map((user) => {
    const base = baseScheduleOf(ctx, user.id);
    return {
      userId: user.id,
      name: user.name,
      employeeNo: user.employeeNo,
      baseScheduleId: base.id,
      baseScheduleCode: base.code,
      cells: dates.map((date) => {
        const schedule = effectiveOn(ctx, user.id, date);
        const isWorkingDay = isWorkingDayOf(ctx, user.id, date);
        const lockedReason =
          dateLockOf(ctx, user.id, date) ??
          (!isWorkingDay
            ? ShiftLockReason.NON_WORKING_DAY
            : conflictingRequestOf(ctx, user.id, date, [schedule])
              ? ShiftLockReason.HAS_REQUEST
              : null);
        return {
          date,
          isWorkingDay,
          scheduleId: schedule.id,
          scheduleCode: schedule.code,
          isAdjusted: schedule.isAdjusted,
          holidayName: ctx.holidays.get(date)?.name ?? null,
          lockedReason,
        };
      }),
    };
  });

  return {
    departmentId: q.departmentId,
    from: q.from,
    to: q.to,
    members,
    schedules: [...ctx.schedules.values()].map((s) => ({
      id: s.id,
      code: s.code,
      name: s.name,
      startTime: minutesToTime(s.startMinute),
      endTime: minutesToTime(s.endMinute),
    })),
    forbiddenTransitions: ctx.forbiddenPairs,
  };
}
