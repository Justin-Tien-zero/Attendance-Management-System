import { randomUUID } from 'node:crypto';
import {
  ErrorCode,
  MOBILITY_OPEN_TASK_STATUSES,
  MobilityAnchorEvent,
  MobilityCaseStatus,
  MobilityRelation,
  MobilityTaskStatus,
  timeToMinutes,
  UserStatus,
  type AddMobilityMemberInput,
  type CreateMobilityCaseInput,
  type CreateMobilityEventInput,
  type UpdateMobilityCaseInput,
  type UpdateMobilityEventInput,
} from '@ams/shared';
import type { PrismaClient } from '@prisma/client';
import { AppError } from '../../lib/app-error';
import { businessDateToString, fromBusinessDate } from '../../lib/datetime';
import type { PrismaTransaction } from '../../lib/prisma';
import type { Actor } from '../users/visibility.service';
import { expandEvent } from './expand';
import { computeDueAt, hostTimezoneOf } from './host-time';
import {
  assertCanCoordinate,
  assertCoordinatePermission,
  coordinatePermission,
  coordinatorCountries,
} from './permission';
import { selectVersionOn } from './playbook-version';

/**
 * 外派案件、成員與錨點事件。
 *
 * 事件的登錄與修正在單一交易內完成，並以 SELECT ... FOR UPDATE 鎖住案件列：
 * 抵達唯一、住址變更的取代都依賴「這件案件目前有哪些事件」，必須序列化。
 */

const UNIQUE_VIOLATION = 'P2002';

interface CaseRow {
  id: string;
  assigneeId: string;
  originCountry: string;
  hostCountry: string;
  status: string;
}

async function loadCase(db: PrismaClient | PrismaTransaction, caseId: string): Promise<CaseRow> {
  const found = await db.mobilityCase.findUnique({
    where: { id: caseId },
    select: { id: true, assigneeId: true, originCountry: true, hostCountry: true, status: true },
  });
  if (!found) throw new AppError(ErrorCode.NOT_FOUND, { params: { resource: 'mobility_case' } });
  return found;
}

function assertActive(mobilityCase: CaseRow): void {
  if (mobilityCase.status !== MobilityCaseStatus.ACTIVE) {
    throw new AppError(ErrorCode.MOBILITY_CASE_CLOSED);
  }
}

async function lockCase(tx: PrismaTransaction, caseId: string): Promise<CaseRow> {
  await tx.$queryRaw`SELECT id FROM mobility_cases WHERE id = ${caseId}::uuid FOR UPDATE`;
  return loadCase(tx, caseId);
}

function isUniqueViolation(error: unknown): boolean {
  return (error as { code?: string }).code === UNIQUE_VIOLATION;
}

// --- 案件 -----------------------------------------------------------------

export async function createCase(
  prisma: PrismaClient,
  actor: Actor,
  input: CreateMobilityCaseInput,
): Promise<{ id: string }> {
  const countries = await coordinatorCountries(prisma, actor);
  assertCoordinatePermission(
    coordinatePermission(actor, countries, {
      hostCountry: input.hostCountry,
      assigneeId: input.assigneeId,
    }),
  );

  const assignee = await prisma.user.findUnique({
    where: { id: input.assigneeId },
    select: { id: true, name: true, status: true },
  });
  if (!assignee) throw new AppError(ErrorCode.NOT_FOUND, { params: { resource: 'user' } });
  if (assignee.status !== UserStatus.ACTIVE) throw new AppError(ErrorCode.MOBILITY_USER_INACTIVE);

  const playbook = await prisma.mobilityPlaybook.findUnique({
    where: {
      originCountry_hostCountry: {
        originCountry: input.originCountry,
        hostCountry: input.hostCountry,
      },
    },
    select: { id: true },
  });
  if (!playbook) throw new AppError(ErrorCode.MOBILITY_PLAYBOOK_NOT_FOUND);

  try {
    return await prisma.$transaction(async (tx) => {
      const created = await tx.mobilityCase.create({
        data: {
          assigneeId: assignee.id,
          originCountry: input.originCountry,
          hostCountry: input.hostCountry,
          cohort: input.cohort ?? null,
          createdById: actor.userId,
        },
        select: { id: true },
      });
      // 本人一律是成員，且是唯一對應系統帳號的成員
      await tx.mobilityCaseMember.create({
        data: {
          caseId: created.id,
          relation: MobilityRelation.SELF,
          name: assignee.name,
          userId: assignee.id,
        },
      });
      return created;
    });
  } catch (error) {
    // 每位外派者最多一件進行中案件，由 partial unique index 保證
    if (isUniqueViolation(error)) throw new AppError(ErrorCode.MOBILITY_ACTIVE_CASE_EXISTS);
    throw error;
  }
}

export async function updateCase(
  prisma: PrismaClient,
  actor: Actor,
  caseId: string,
  input: UpdateMobilityCaseInput,
): Promise<void> {
  const mobilityCase = await loadCase(prisma, caseId);
  await assertCanCoordinate(prisma, actor, mobilityCase);

  const data: { status?: string; closedAt?: Date | null; cohort?: string | null } = {};
  if (input.cohort !== undefined) data.cohort = input.cohort;
  if (input.status !== undefined && input.status !== mobilityCase.status) {
    data.status = input.status;
    data.closedAt = input.status === MobilityCaseStatus.CLOSED ? new Date() : null;
  }

  try {
    await prisma.mobilityCase.update({ where: { id: caseId }, data });
  } catch (error) {
    // 重新開啟時，外派者可能已有另一件進行中的案件
    if (isUniqueViolation(error)) throw new AppError(ErrorCode.MOBILITY_ACTIVE_CASE_EXISTS);
    throw error;
  }
}

export async function addMember(
  prisma: PrismaClient,
  actor: Actor,
  caseId: string,
  input: AddMobilityMemberInput,
): Promise<{ id: string }> {
  const mobilityCase = await loadCase(prisma, caseId);
  await assertCanCoordinate(prisma, actor, mobilityCase);
  assertActive(mobilityCase);

  return prisma.mobilityCaseMember.create({
    data: { caseId, relation: input.relation, name: input.name, userId: null },
    select: { id: true },
  });
}

// --- 事件 -----------------------------------------------------------------

/** 外派者本人只能登錄住址變更；其餘事件操作都需要承辦權限。 */
async function assertCanRecordEvent(
  prisma: PrismaClient,
  actor: Actor,
  mobilityCase: CaseRow,
  type: string,
): Promise<void> {
  if (type === MobilityAnchorEvent.ADDRESS_CHANGE && mobilityCase.assigneeId === actor.userId) {
    return;
  }
  await assertCanCoordinate(prisma, actor, mobilityCase);
}

/** 各成員的抵達日（派駐地日期）。沒有抵達事件的成員不在結果中。 */
async function arrivalDates(
  tx: PrismaTransaction,
  caseId: string,
  excludeEventId?: string,
): Promise<Map<string, string>> {
  const rows = await tx.mobilityCaseEventMember.findMany({
    where: {
      event: {
        caseId,
        type: MobilityAnchorEvent.ARRIVAL,
        ...(excludeEventId ? { id: { not: excludeEventId } } : {}),
      },
    },
    select: { memberId: true, event: { select: { occurredOn: true } } },
  });
  return new Map(rows.map((r) => [r.memberId, businessDateToString(r.event.occurredOn)]));
}

function assertAfterArrival(
  members: { id: string; name: string }[],
  arrivals: Map<string, string>,
  occurredOn: string,
): void {
  for (const member of members) {
    const arrivedOn = arrivals.get(member.id);
    if (!arrivedOn || occurredOn < arrivedOn) {
      throw new AppError(ErrorCode.MOBILITY_EVENT_BEFORE_ARRIVAL, {
        params: { memberName: member.name },
      });
    }
  }
}

export async function createEvent(
  prisma: PrismaClient,
  actor: Actor,
  caseId: string,
  input: CreateMobilityEventInput,
): Promise<{ id: string }> {
  await assertCanRecordEvent(prisma, actor, await loadCase(prisma, caseId), input.type);

  return prisma.$transaction(async (tx) => {
    const mobilityCase = await lockCase(tx, caseId);
    assertActive(mobilityCase);

    const members = await tx.mobilityCaseMember.findMany({
      where: { caseId, id: { in: input.memberIds } },
      select: { id: true, name: true, relation: true },
    });
    if (members.length !== input.memberIds.length) {
      throw new AppError(ErrorCode.NOT_FOUND, { params: { resource: 'mobility_member' } });
    }

    const arrivals = await arrivalDates(tx, caseId);
    if (input.type === MobilityAnchorEvent.ARRIVAL) {
      const arrived = members.find((m) => arrivals.has(m.id));
      if (arrived) {
        throw new AppError(ErrorCode.MOBILITY_ARRIVAL_EXISTS, {
          params: { memberName: arrived.name },
        });
      }
    } else {
      assertAfterArrival(members, arrivals, input.occurredOn);
    }

    // 版本依事件發生日選用，並於此鎖定：之後修正發生日不會換版本
    const versions = await tx.mobilityPlaybookVersion.findMany({
      where: {
        playbook: {
          originCountry: mobilityCase.originCountry,
          hostCountry: mobilityCase.hostCountry,
        },
      },
      select: { id: true, effectiveFrom: true },
    });
    const version = selectVersionOn(
      versions.map((v) => ({ id: v.id, effectiveFrom: businessDateToString(v.effectiveFrom) })),
      input.occurredOn,
    );
    if (!version) {
      throw new AppError(ErrorCode.MOBILITY_PLAYBOOK_VERSION_NOT_EFFECTIVE, {
        params: { date: input.occurredOn },
      });
    }

    const steps = await tx.mobilityStepTemplate.findMany({
      where: { versionId: version.id, anchorEvent: input.type },
      orderBy: { sortOrder: 'asc' },
      include: { dependencies: { select: { dependsOn: { select: { code: true } } } } },
    });

    const occurredMinute = input.occurredTime === null ? null : timeToMinutes(input.occurredTime);
    const expanded = expandEvent({
      steps: steps.map((s) => ({
        id: s.id,
        code: s.code,
        scope: s.scope,
        appliesTo: s.appliesTo,
        offsetValue: s.offsetValue,
        offsetUnit: s.offsetUnit,
        dependsOn: s.dependencies.map((d) => d.dependsOn.code),
      })),
      members,
      anchor: { occurredOn: input.occurredOn, occurredMinute },
      timeZone: hostTimezoneOf(mobilityCase.hostCountry),
    });

    const event = await tx.mobilityCaseEvent.create({
      data: {
        caseId,
        type: input.type,
        occurredOn: fromBusinessDate(input.occurredOn),
        occurredMinute,
        playbookVersionId: version.id,
        recordedById: actor.userId,
        members: { create: members.map((m) => ({ memberId: m.id })) },
      },
      select: { id: true },
    });

    const idByKey = new Map(expanded.map((t) => [t.key, randomUUID()]));
    await tx.mobilityTask.createMany({
      data: expanded.map((t) => ({
        id: idByKey.get(t.key)!,
        caseId,
        eventId: event.id,
        memberId: t.memberId,
        stepTemplateId: t.stepId,
        status: MobilityTaskStatus.TODO,
        dueAt: t.dueAt,
      })),
    });
    await tx.mobilityTaskDependency.createMany({
      data: expanded.flatMap((t) =>
        t.prerequisiteKeys.map((key) => ({
          taskId: idByKey.get(t.key)!,
          dependsOnTaskId: idByKey.get(key)!,
        })),
      ),
    });
    await tx.mobilityTaskActivity.createMany({
      data: expanded.map((t) => ({
        taskId: idByKey.get(t.key)!,
        actorId: actor.userId,
        fromStatus: null,
        toStatus: MobilityTaskStatus.TODO,
      })),
    });

    if (input.type === MobilityAnchorEvent.ADDRESS_CHANGE) {
      await supersedePreviousAddressTasks(tx, actor, caseId, event.id, expanded);
    }

    return event;
  });
}

/**
 * 新的住址變更取代先前住址變更中未結束、且「步驟代碼 × 成員」相同的待辦。
 *
 * 以步驟代碼而非步驟 id 比對：兩次住址變更可能採用不同的手冊版本，
 * 同一個手續在兩個版本中是不同的步驟列，但代碼相同。
 */
async function supersedePreviousAddressTasks(
  tx: PrismaTransaction,
  actor: Actor,
  caseId: string,
  newEventId: string,
  expanded: { stepCode: string; memberId: string | null }[],
): Promise<void> {
  const replaced = new Set(expanded.map((t) => `${t.stepCode}|${t.memberId ?? ''}`));
  const candidates = await tx.mobilityTask.findMany({
    where: {
      caseId,
      eventId: { not: newEventId },
      event: { type: MobilityAnchorEvent.ADDRESS_CHANGE },
      status: { in: [...MOBILITY_OPEN_TASK_STATUSES] },
    },
    select: { id: true, status: true, memberId: true, stepTemplate: { select: { code: true } } },
  });
  const superseded = candidates.filter((t) =>
    replaced.has(`${t.stepTemplate.code}|${t.memberId ?? ''}`),
  );
  if (superseded.length === 0) return;

  await tx.mobilityTask.updateMany({
    where: { id: { in: superseded.map((t) => t.id) } },
    data: { status: MobilityTaskStatus.SUPERSEDED, blockedReason: null },
  });
  await tx.mobilityTaskActivity.createMany({
    data: superseded.map((t) => ({
      taskId: t.id,
      actorId: actor.userId,
      fromStatus: t.status,
      toStatus: MobilityTaskStatus.SUPERSEDED,
    })),
  });
}

/**
 * 修正事件的發生日與時刻：未結束的待辦依新日期重算到期時間，
 * 已完成、不適用與已被取代的待辦不變，採用的手冊版本也不變。
 */
export async function updateEvent(
  prisma: PrismaClient,
  actor: Actor,
  caseId: string,
  eventId: string,
  input: UpdateMobilityEventInput,
): Promise<void> {
  await assertCanCoordinate(prisma, actor, await loadCase(prisma, caseId));

  await prisma.$transaction(async (tx) => {
    const mobilityCase = await lockCase(tx, caseId);
    assertActive(mobilityCase);

    const event = await tx.mobilityCaseEvent.findFirst({
      where: { id: eventId, caseId },
      select: {
        id: true,
        type: true,
        members: { select: { member: { select: { id: true, name: true } } } },
      },
    });
    if (!event) throw new AppError(ErrorCode.NOT_FOUND, { params: { resource: 'mobility_event' } });

    if (event.type === MobilityAnchorEvent.ADDRESS_CHANGE) {
      assertAfterArrival(
        event.members.map((m) => m.member),
        await arrivalDates(tx, caseId),
        input.occurredOn,
      );
    }

    const occurredMinute = input.occurredTime === null ? null : timeToMinutes(input.occurredTime);
    await tx.mobilityCaseEvent.update({
      where: { id: eventId },
      data: { occurredOn: fromBusinessDate(input.occurredOn), occurredMinute },
    });

    const timeZone = hostTimezoneOf(mobilityCase.hostCountry);
    const tasks = await tx.mobilityTask.findMany({
      where: { eventId, status: { in: [...MOBILITY_OPEN_TASK_STATUSES] } },
      select: { id: true, stepTemplate: { select: { offsetValue: true, offsetUnit: true } } },
    });
    for (const task of tasks) {
      await tx.mobilityTask.update({
        where: { id: task.id },
        data: {
          dueAt: computeDueAt(
            { occurredOn: input.occurredOn, occurredMinute },
            { value: task.stepTemplate.offsetValue, unit: task.stepTemplate.offsetUnit },
            timeZone,
          ),
        },
      });
    }
  });
}
