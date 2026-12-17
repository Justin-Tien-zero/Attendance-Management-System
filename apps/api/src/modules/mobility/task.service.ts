import {
  ErrorCode,
  MOBILITY_SATISFIED_TASK_STATUSES,
  MobilityCaseStatus,
  MobilityStepOwner,
  MobilityTaskAction,
  MobilityTaskStatus,
  type MobilityTaskActionInput,
  type MobilityTaskStatus as Status,
} from '@ams/shared';
import type { PrismaClient } from '@prisma/client';
import { AppError } from '../../lib/app-error';
import type { Actor } from '../users/visibility.service';
import {
  assertCoordinatePermission,
  canViewCase,
  coordinatePermission,
  coordinatorCountries,
} from './permission';
import { ASSIGNEE_ACTIONS, transition } from './task-transition';

/**
 * 待辦的處理與證明文件。
 *
 * 權限：外派者本人只能對負責方為本人的待辦做「開始」與「完成」；
 * 其餘動作、以及其他負責方的待辦，只有承辦人能處理（且不得是自己的案件）。
 */

async function loadTaskContext(prisma: PrismaClient, taskId: string) {
  const task = await prisma.mobilityTask.findUnique({
    where: { id: taskId },
    select: {
      id: true,
      status: true,
      case: { select: { id: true, assigneeId: true, hostCountry: true, status: true } },
      stepTemplate: { select: { owner: true, requiresEvidence: true } },
      dependencies: { select: { dependsOn: { select: { status: true } } } },
      _count: { select: { evidence: true } },
    },
  });
  if (!task) throw new AppError(ErrorCode.NOT_FOUND, { params: { resource: 'mobility_task' } });
  return task;
}

type TaskContext = Awaited<ReturnType<typeof loadTaskContext>>;

/** 能否對這筆待辦執行此動作。不能時拋出對應的錯誤。 */
async function assertCanAct(
  prisma: PrismaClient,
  actor: Actor,
  task: TaskContext,
  action: MobilityTaskActionInput['action'],
): Promise<void> {
  const countries = await coordinatorCountries(prisma, actor);
  const permission = coordinatePermission(actor, countries, task.case);
  if (permission === 'ok') return;

  const isAssignee = task.case.assigneeId === actor.userId;
  if (
    isAssignee &&
    task.stepTemplate.owner === MobilityStepOwner.ASSIGNEE &&
    ASSIGNEE_ACTIONS.includes(action)
  ) {
    return;
  }
  // 看不到的案件一律回報權限不足；自己的案件且握有承辦權限時才回報「不得承辦自己」
  if (!canViewCase(actor, countries, task.case)) throw new AppError(ErrorCode.FORBIDDEN);
  assertCoordinatePermission(permission);
}

export async function applyTaskAction(
  prisma: PrismaClient,
  actor: Actor,
  taskId: string,
  input: MobilityTaskActionInput,
): Promise<void> {
  const task = await loadTaskContext(prisma, taskId);
  await assertCanAct(prisma, actor, task, input.action);
  if (task.case.status !== MobilityCaseStatus.ACTIVE) {
    throw new AppError(ErrorCode.MOBILITY_CASE_CLOSED);
  }

  const result = transition(input.action, task.status as Status);
  if (!result.ok) {
    throw new AppError(
      result.reason === 'closed'
        ? ErrorCode.MOBILITY_TASK_CLOSED
        : ErrorCode.MOBILITY_TASK_INVALID_TRANSITION,
    );
  }

  if (input.action === MobilityTaskAction.COMPLETE) {
    const pending = task.dependencies.some(
      (d) => !MOBILITY_SATISFIED_TASK_STATUSES.includes(d.dependsOn.status as Status),
    );
    if (pending) throw new AppError(ErrorCode.MOBILITY_TASK_PREREQUISITE_PENDING);
    if (task.stepTemplate.requiresEvidence && task._count.evidence === 0) {
      throw new AppError(ErrorCode.MOBILITY_TASK_EVIDENCE_REQUIRED);
    }
  }

  const completing = result.to === MobilityTaskStatus.DONE;
  await prisma.$transaction(async (tx) => {
    // 以目前狀態為條件更新：兩個人同時操作時，後到者不會蓋掉先到者的結果
    const { count } = await tx.mobilityTask.updateMany({
      where: { id: taskId, status: task.status },
      data: {
        status: result.to,
        blockedReason: result.to === MobilityTaskStatus.BLOCKED ? (input.reason ?? null) : null,
        completedAt: completing ? new Date() : null,
        completedById: completing ? actor.userId : null,
      },
    });
    if (count === 0) throw new AppError(ErrorCode.MOBILITY_TASK_INVALID_TRANSITION);

    await tx.mobilityTaskActivity.create({
      data: {
        taskId,
        actorId: actor.userId,
        fromStatus: task.status,
        toStatus: result.to,
        reason: input.reason ?? null,
      },
    });
  });
}

// --- 證明文件 -------------------------------------------------------------

/** 能否上傳證明：外派者本人或可承辦此案件者，且案件進行中、待辦未被取代。 */
export async function assertCanUploadEvidence(
  prisma: PrismaClient,
  actor: Actor,
  taskId: string,
): Promise<void> {
  const task = await loadTaskContext(prisma, taskId);
  const countries = await coordinatorCountries(prisma, actor);
  if (task.case.assigneeId !== actor.userId) {
    assertCoordinatePermission(coordinatePermission(actor, countries, task.case));
  }
  if (task.case.status !== MobilityCaseStatus.ACTIVE) {
    throw new AppError(ErrorCode.MOBILITY_CASE_CLOSED);
  }
  if (task.status === MobilityTaskStatus.SUPERSEDED) {
    throw new AppError(ErrorCode.MOBILITY_TASK_CLOSED);
  }
}

/**
 * 取得可下載的證明文件。權限只看外派案件本身：管理者、該國承辦人與外派者本人。
 * 管理鏈上層不在其中——這正是證明文件不與假單附件共用資料表的原因。
 */
export async function getEvidenceForDownload(prisma: PrismaClient, actor: Actor, id: string) {
  const evidence = await prisma.mobilityEvidence.findUnique({
    where: { id },
    select: {
      fileName: true,
      storedName: true,
      mimeType: true,
      task: { select: { case: { select: { assigneeId: true, hostCountry: true } } } },
    },
  });
  if (!evidence) throw new AppError(ErrorCode.NOT_FOUND);
  const countries = await coordinatorCountries(prisma, actor);
  if (!canViewCase(actor, countries, evidence.task.case)) throw new AppError(ErrorCode.FORBIDDEN);
  return evidence;
}
