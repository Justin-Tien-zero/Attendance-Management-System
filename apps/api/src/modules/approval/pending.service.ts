import {
  ApprovalStepStatus,
  RequestType,
  type ListPendingApprovalsQuery,
  type PendingApprovalItem,
} from '@ams/shared';
import type { Prisma, PrismaClient } from '@prisma/client';
import { fromBusinessDate } from '../../lib/datetime';
import { principalsDelegatingTo } from './delegation.service';

/**
 * 待簽核清單。
 *
 * 包含指派給自己的關卡，以及因原簽核人請假而轉派過來的關卡（查詢時推導）。
 * 代理人不得代簽自己提出的單據，因此排除申請人為自己的關卡。
 */
export async function listPendingApprovals(
  prisma: PrismaClient,
  actorId: string,
  q: ListPendingApprovalsQuery,
  now: Date = new Date(),
): Promise<{ items: PendingApprovalItem[]; total: number }> {
  const principals = await principalsDelegatingTo(prisma, actorId, now);
  const approverIds = [actorId, ...principals];

  const where: Prisma.ApprovalStepWhereInput = {
    approverId: { in: approverIds },
    status: ApprovalStepStatus.PENDING,
    ...(q.requestType ? { requestType: q.requestType } : {}),
  };

  const steps = await prisma.approvalStep.findMany({
    where,
    include: { approver: { select: { name: true } } },
    orderBy: { createdAt: 'asc' },
  });

  // 一次載入兩種單據，避免逐筆查詢
  const leaveIds = steps.filter((s) => s.requestType === RequestType.LEAVE).map((s) => s.requestId);
  const otIds = steps.filter((s) => s.requestType === RequestType.OVERTIME).map((s) => s.requestId);
  const [leaves, overtimes, totals] = await Promise.all([
    leaveIds.length
      ? prisma.leaveRequest.findMany({
          where: { id: { in: leaveIds } },
          include: {
            user: { select: { name: true, department: { select: { name: true } } } },
            leaveType: { select: { code: true } },
          },
        })
      : [],
    otIds.length
      ? prisma.overtimeRequest.findMany({
          where: { id: { in: otIds } },
          include: { user: { select: { name: true, department: { select: { name: true } } } } },
        })
      : [],
    prisma.approvalStep.groupBy({
      by: ['requestType', 'requestId'],
      where: { requestId: { in: [...leaveIds, ...otIds] } },
      _count: { _all: true },
    }),
  ]);
  const leaveById = new Map(leaves.map((l) => [l.id, l]));
  const otById = new Map(overtimes.map((o) => [o.id, o]));
  const totalSteps = new Map(totals.map((t) => [t.requestType + ':' + t.requestId, t._count._all]));

  let items: PendingApprovalItem[] = [];
  for (const step of steps) {
    const isDelegated = step.approverId !== actorId;
    const base = {
      stepId: step.id,
      requestType: step.requestType as RequestType,
      requestId: step.requestId,
      stepOrder: step.stepOrder,
      totalSteps: totalSteps.get(step.requestType + ':' + step.requestId) ?? 1,
      submittedAt: step.createdAt.toISOString(),
      isDelegated,
      onBehalfOfId: isDelegated ? step.approverId : null,
      onBehalfOfName: isDelegated ? step.approver.name : null,
    };

    if (step.requestType === RequestType.LEAVE) {
      const l = leaveById.get(step.requestId);
      if (!l || l.userId === actorId) continue;
      items.push({
        ...base,
        requesterId: l.userId,
        requesterName: l.user.name,
        departmentName: l.user.department?.name ?? null,
        leaveTypeCode: l.leaveType.code,
        startAt: l.startAt.toISOString(),
        endAt: l.endAt.toISOString(),
        minutes: l.totalMinutes,
      });
    } else {
      const o = otById.get(step.requestId);
      if (!o || o.userId === actorId) continue;
      items.push({
        ...base,
        requesterId: o.userId,
        requesterName: o.user.name,
        departmentName: o.user.department?.name ?? null,
        leaveTypeCode: null,
        startAt: o.startAt.toISOString(),
        endAt: o.endAt.toISOString(),
        minutes: o.requestedMinutes,
      });
    }
  }

  if (q.requesterId) items = items.filter((i) => i.requesterId === q.requesterId);
  if (q.from) items = items.filter((i) => new Date(i.endAt) >= fromBusinessDate(q.from!));
  if (q.to) {
    const end = new Date(fromBusinessDate(q.to).getTime() + 24 * 60 * 60_000);
    items = items.filter((i) => new Date(i.startAt) < end);
  }

  const total = items.length;
  const start = (q.page - 1) * q.pageSize;
  return { items: items.slice(start, start + q.pageSize), total };
}

/** 待簽件數，供首頁顯示。 */
export async function countPendingApprovals(
  prisma: PrismaClient,
  actorId: string,
): Promise<number> {
  const { total } = await listPendingApprovals(prisma, actorId, { page: 1, pageSize: 1 });
  return total;
}
