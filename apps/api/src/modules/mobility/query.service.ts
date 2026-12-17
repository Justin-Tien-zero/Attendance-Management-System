import {
  ErrorCode,
  minutesToTime,
  MOBILITY_DUE_SOON_DAYS,
  MOBILITY_OPEN_TASK_STATUSES,
  MOBILITY_SATISFIED_TASK_STATUSES,
  MobilityTaskStatus,
  UserStatus,
  type MobilityAnchorEvent,
  type MobilityAssignableUser,
  type MobilityCaseDetail,
  type MobilityCaseListQuery,
  type MobilityCaseStatus,
  type MobilityCaseSummary,
  type MobilityCountry,
  type MobilityRelation,
  type MobilityTask,
  type MobilityTaskCounts,
  type MobilityTaskStatus as Status,
} from '@ams/shared';
import { Prisma, type PrismaClient } from '@prisma/client';
import { AppError } from '../../lib/app-error';
import { businessDateToString } from '../../lib/datetime';
import type { Actor } from '../users/visibility.service';
import { hostTimezoneOf } from './host-time';
import {
  assertIsCoordinator,
  canViewCase,
  coordinatePermission,
  coordinatorCountries,
} from './permission';
import { toStep } from './playbook.service';

/**
 * 案件總覽與明細。
 *
 * 「等待中」與「逾期」在這裡推導，不存在資料庫：
 *   - 逾期：未結束且 now > 到期時間點
 *   - 等待中：未結束且有前置待辦不是已完成或不適用
 *   - 即將到期：未結束、未逾期，且於 MOBILITY_DUE_SOON_DAYS 天內到期
 */

const DAY_MS = 24 * 3600 * 1000;
const OPEN = new Set<string>(MOBILITY_OPEN_TASK_STATUSES);
const SATISFIED = new Set<string>(MOBILITY_SATISFIED_TASK_STATUSES);

function emptyCounts(): MobilityTaskCounts {
  return { open: 0, overdue: 0, blocked: 0, dueSoon: 0 };
}

/** 單筆待辦對數量的貢獻。總覽（SQL 聚合）與明細（記憶體）必須得出相同的數字。 */
function countTask(counts: MobilityTaskCounts, status: string, dueAt: Date, now: Date): void {
  if (!OPEN.has(status)) return;
  counts.open += 1;
  if (status === MobilityTaskStatus.BLOCKED) counts.blocked += 1;
  if (now.getTime() > dueAt.getTime()) counts.overdue += 1;
  else if (dueAt.getTime() - now.getTime() <= MOBILITY_DUE_SOON_DAYS * DAY_MS) counts.dueSoon += 1;
}

interface AggregateRow {
  case_id: string;
  open: bigint;
  overdue: bigint;
  blocked: bigint;
  due_soon: bigint;
  next_due: Date | null;
}

/**
 * 案件總覽。查詢數固定為兩次（案件、待辦聚合），不隨案件數增加。
 * 只列出 actor 有承辦權限的國家；外派者本人的入口另走 my-case。
 */
export async function listCases(
  prisma: PrismaClient,
  actor: Actor,
  query: MobilityCaseListQuery,
  now: Date = new Date(),
): Promise<MobilityCaseSummary[]> {
  const countries = await assertIsCoordinator(prisma, actor);
  const visible = [...countries].filter((c) => !query.hostCountry || c === query.hostCountry);
  if (visible.length === 0) return [];

  const cases = await prisma.mobilityCase.findMany({
    where: { hostCountry: { in: visible }, ...(query.status ? { status: query.status } : {}) },
    include: { assignee: { select: { id: true, name: true, employeeNo: true } } },
  });
  if (cases.length === 0) return [];

  const soon = new Date(now.getTime() + MOBILITY_DUE_SOON_DAYS * DAY_MS);
  const open = Prisma.join([...MOBILITY_OPEN_TASK_STATUSES]);
  const rows = await prisma.$queryRaw<AggregateRow[]>`
    SELECT case_id,
      COUNT(*) FILTER (WHERE status IN (${open})) AS open,
      COUNT(*) FILTER (WHERE status IN (${open}) AND due_at < ${now}) AS overdue,
      COUNT(*) FILTER (WHERE status = ${MobilityTaskStatus.BLOCKED}) AS blocked,
      COUNT(*) FILTER (WHERE status IN (${open}) AND due_at >= ${now} AND due_at <= ${soon}) AS due_soon,
      MIN(due_at) FILTER (WHERE status IN (${open})) AS next_due
    FROM mobility_tasks
    WHERE case_id IN (${Prisma.join(cases.map((c) => Prisma.sql`${c.id}::uuid`))})
    GROUP BY case_id
  `;
  const byCase = new Map(rows.map((r) => [r.case_id, r]));

  const summaries = cases.map((c): MobilityCaseSummary => {
    const row = byCase.get(c.id);
    return {
      id: c.id,
      assignee: c.assignee,
      originCountry: c.originCountry as MobilityCountry,
      hostCountry: c.hostCountry as MobilityCountry,
      status: c.status as MobilityCaseStatus,
      cohort: c.cohort,
      counts: row
        ? {
            open: Number(row.open),
            overdue: Number(row.overdue),
            blocked: Number(row.blocked),
            dueSoon: Number(row.due_soon),
          }
        : emptyCounts(),
      nextDueAt: row?.next_due?.toISOString() ?? null,
      createdAt: c.createdAt.toISOString(),
    };
  });

  return summaries
    .filter(
      (s) =>
        (!query.overdue || s.counts.overdue > 0) &&
        (!query.blocked || s.counts.blocked > 0) &&
        (!query.dueSoon || s.counts.dueSoon > 0),
    )
    .sort((a, b) => {
      // 有未結束待辦者依最早到期排在前面，沒有者排在最後
      if (a.nextDueAt === b.nextDueAt) return a.createdAt.localeCompare(b.createdAt);
      if (a.nextDueAt === null) return 1;
      if (b.nextDueAt === null) return -1;
      return a.nextDueAt.localeCompare(b.nextDueAt);
    });
}

const person = { select: { id: true, name: true } } as const;

async function loadCaseDetail(prisma: PrismaClient, caseId: string) {
  return prisma.mobilityCase.findUnique({
    where: { id: caseId },
    include: {
      assignee: { select: { id: true, name: true, employeeNo: true } },
      members: { orderBy: { createdAt: 'asc' } },
      events: {
        orderBy: [{ occurredOn: 'asc' }, { createdAt: 'asc' }],
        include: {
          members: { select: { memberId: true } },
          playbookVersion: { select: { effectiveFrom: true } },
          recordedBy: person,
        },
      },
      tasks: {
        orderBy: [{ dueAt: 'asc' }],
        include: {
          stepTemplate: true,
          completedBy: person,
          dependencies: { select: { dependsOn: { select: { id: true, status: true } } } },
          evidence: { orderBy: { createdAt: 'asc' }, include: { uploadedBy: person } },
          activities: { orderBy: { createdAt: 'asc' }, include: { actor: person } },
        },
      },
    },
  });
}

type LoadedCase = NonNullable<Awaited<ReturnType<typeof loadCaseDetail>>>;

function toDetail(
  c: LoadedCase,
  actor: Actor,
  countries: Set<string>,
  now: Date,
): MobilityCaseDetail {
  const counts = emptyCounts();
  let nextDueAt: Date | null = null;

  const tasks = c.tasks.map((t): MobilityTask => {
    countTask(counts, t.status, t.dueAt, now);
    const open = OPEN.has(t.status);
    if (open && (!nextDueAt || t.dueAt < nextDueAt)) nextDueAt = t.dueAt;
    const step = toStep(t.stepTemplate);
    return {
      id: t.id,
      eventId: t.eventId,
      memberId: t.memberId,
      step: {
        code: step.code,
        offsetUnit: step.offsetUnit,
        scope: step.scope,
        deadlineKind: step.deadlineKind,
        owner: step.owner,
        requiresEvidence: step.requiresEvidence,
        legalBasis: step.legalBasis,
        texts: step.texts,
      },
      status: t.status as Status,
      isWaiting: open && t.dependencies.some((d) => !SATISFIED.has(d.dependsOn.status)),
      isOverdue: open && now.getTime() > t.dueAt.getTime(),
      dueAt: t.dueAt.toISOString(),
      blockedReason: t.blockedReason,
      completedAt: t.completedAt?.toISOString() ?? null,
      completedBy: t.completedBy,
      prerequisiteTaskIds: t.dependencies.map((d) => d.dependsOn.id),
      evidence: t.evidence.map((e) => ({
        id: e.id,
        fileName: e.fileName,
        mimeType: e.mimeType,
        sizeBytes: e.sizeBytes,
        uploadedBy: e.uploadedBy,
        createdAt: e.createdAt.toISOString(),
      })),
      activities: t.activities.map((a) => ({
        id: a.id,
        actor: a.actor,
        fromStatus: a.fromStatus as Status | null,
        toStatus: a.toStatus as Status,
        reason: a.reason,
        createdAt: a.createdAt.toISOString(),
      })),
    };
  });

  return {
    id: c.id,
    assignee: c.assignee,
    originCountry: c.originCountry as MobilityCountry,
    hostCountry: c.hostCountry as MobilityCountry,
    status: c.status as MobilityCaseStatus,
    cohort: c.cohort,
    counts,
    nextDueAt: (nextDueAt as Date | null)?.toISOString() ?? null,
    createdAt: c.createdAt.toISOString(),
    hostTimezone: hostTimezoneOf(c.hostCountry),
    members: c.members.map((m) => ({
      id: m.id,
      relation: m.relation as MobilityRelation,
      name: m.name,
      userId: m.userId,
    })),
    events: c.events.map((e) => ({
      id: e.id,
      type: e.type as MobilityAnchorEvent,
      occurredOn: businessDateToString(e.occurredOn),
      occurredTime: e.occurredMinute === null ? null : minutesToTime(e.occurredMinute),
      memberIds: e.members.map((m) => m.memberId),
      playbookVersionId: e.playbookVersionId,
      effectiveFrom: businessDateToString(e.playbookVersion.effectiveFrom),
      recordedBy: e.recordedBy,
      createdAt: e.createdAt.toISOString(),
    })),
    tasks,
    canCoordinate: coordinatePermission(actor, countries, c) === 'ok',
    viewerIsAssignee: c.assigneeId === actor.userId,
  };
}

export async function getCaseDetail(
  prisma: PrismaClient,
  actor: Actor,
  caseId: string,
  now: Date = new Date(),
): Promise<MobilityCaseDetail> {
  const [found, countries] = await Promise.all([
    loadCaseDetail(prisma, caseId),
    coordinatorCountries(prisma, actor),
  ]);
  if (!found) throw new AppError(ErrorCode.NOT_FOUND, { params: { resource: 'mobility_case' } });
  if (!canViewCase(actor, countries, found)) throw new AppError(ErrorCode.FORBIDDEN);
  return toDetail(found, actor, countries, now);
}

/** 外派者本人的案件：進行中者優先，其次為最近一件。沒有任何案件時為 null。 */
export async function getMyCase(
  prisma: PrismaClient,
  actor: Actor,
  now: Date = new Date(),
): Promise<MobilityCaseDetail | null> {
  const mine = await prisma.mobilityCase.findFirst({
    where: { assigneeId: actor.userId },
    // 'active' 依字典序排在 'closed' 之前
    orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
    select: { id: true },
  });
  return mine ? getCaseDetail(prisma, actor, mine.id, now) : null;
}

/**
 * 建立案件時可選的外派者：所有在職使用者。
 *
 * 使用者清單（/users）只開放給管理者，非管理者的承辦人因此無從挑人；
 * 這裡只回傳挑人所需的欄位，且只開放給管理者與承辦人。
 */
export async function listAssignableUsers(
  prisma: PrismaClient,
  actor: Actor,
): Promise<MobilityAssignableUser[]> {
  await assertIsCoordinator(prisma, actor);
  const users = await prisma.user.findMany({
    where: { status: UserStatus.ACTIVE },
    select: { id: true, name: true, employeeNo: true, department: { select: { name: true } } },
    orderBy: { employeeNo: 'asc' },
  });
  return users.map((u) => ({
    id: u.id,
    name: u.name,
    employeeNo: u.employeeNo,
    departmentName: u.department?.name ?? null,
  }));
}
