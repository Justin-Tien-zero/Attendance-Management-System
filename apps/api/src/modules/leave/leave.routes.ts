import {
  ErrorCode,
  RequestType,
  Role,
  cancelLeaveRequestSchema,
  createLeaveRequestForUserSchema,
  createLeaveRequestSchema,
  listLeaveRequestsQuerySchema,
  previewLeaveDurationSchema,
  type ApprovalStepDetail,
  type CreateLeaveRequestForUserInput,
  type CreateLeaveRequestInput,
  type LeaveRequestDetail,
  type ListLeaveRequestsQuery,
  type PreviewLeaveDurationInput,
} from '@ams/shared';
import type { LeaveRequest, Prisma, PrismaClient } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import type { Env } from '../../config/env';
import { AppError } from '../../lib/app-error';
import { fromBusinessDate } from '../../lib/datetime';
import {
  authenticate,
  requireAuth,
  requirePasswordChanged,
  requireRole,
} from '../../middleware/auth';
import { asyncHandler } from '../../middleware/error';
import { body, params, query, validate } from '../../middleware/validate';
import { notifyPendingApprover } from '../approval/notify.service';
import { sendDeputyInvitation } from '../deputy/deputy.routes';
import type { MailPort } from '../mail/mail-port';
import { assertCanAccessUser, visibleUserFilter } from '../users/visibility.service';
import { cancelLeaveRequest, createLeaveRequest, previewLeave } from './leave.service';

export interface LeaveRouterDeps {
  prisma: PrismaClient;
  env: Env;
  mailer: MailPort;
}
/** 送單後通知第一關簽核人。交易已提交，寄信失敗不影響單據。 */
async function notifyFirstStep(
  prisma: PrismaClient,
  env: Env,
  mailer: MailPort,
  requestType: RequestType,
  requestId: string,
): Promise<void> {
  const first = await prisma.approvalStep.findFirst({
    where: { requestType, requestId, stepOrder: 1 },
    select: { approverId: true },
  });
  if (first)
    await notifyPendingApprover(prisma, env, mailer, requestType, requestId, first.approverId);
}

const idParams = z.object({ id: z.string().uuid() });

export const leaveInclude = {
  user: { select: { name: true, department: { select: { name: true } } } },
  leaveType: { select: { code: true } },
  deputy: { select: { name: true } },
  attachment: { select: { fileName: true } },
} satisfies Prisma.LeaveRequestInclude;

type LeaveWithRelations = LeaveRequest & {
  user: { name: string; department: { name: string } | null };
  leaveType: { code: string };
  deputy: { name: string } | null;
  attachment: { fileName: string } | null;
};

export function toLeaveDetail(r: LeaveWithRelations): LeaveRequestDetail {
  return {
    id: r.id,
    userId: r.userId,
    userName: r.user.name,
    unit: r.unit as LeaveRequestDetail['unit'],
    departmentName: r.user.department?.name ?? null,
    leaveTypeId: r.leaveTypeId,
    leaveTypeCode: r.leaveType.code,
    startAt: r.startAt.toISOString(),
    endAt: r.endAt.toISOString(),
    totalMinutes: r.totalMinutes,
    reason: r.reason,
    status: r.status as LeaveRequestDetail['status'],
    deputyId: r.deputyId,
    deputyName: r.deputy?.name ?? null,
    deputyStatus: r.deputyStatus as LeaveRequestDetail['deputyStatus'],
    deputyRejectionReason: r.deputyRejectionReason,
    attachmentId: r.attachmentId,
    attachmentFileName: r.attachment?.fileName ?? null,
    createdByAdminId: r.createdByAdminId,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

/** 單據的簽核歷程：含原指定簽核人與實際簽核人。 */
export async function loadApprovalHistory(
  prisma: PrismaClient,
  requestType: string,
  requestId: string,
): Promise<ApprovalStepDetail[]> {
  const steps = await prisma.approvalStep.findMany({
    where: { requestType, requestId },
    include: { approver: { select: { name: true } }, actedBy: { select: { name: true } } },
    orderBy: { stepOrder: 'asc' },
  });
  return steps.map((s) => ({
    id: s.id,
    stepOrder: s.stepOrder,
    status: s.status as ApprovalStepDetail['status'],
    approverId: s.approverId,
    approverName: s.approver.name,
    actedById: s.actedById,
    actedByName: s.actedBy?.name ?? null,
    comment: s.comment,
    actedAt: s.actedAt?.toISOString() ?? null,
  }));
}

async function loadFull(prisma: PrismaClient, id: string) {
  return prisma.leaveRequest.findUniqueOrThrow({ where: { id }, include: leaveInclude });
}

export function createLeaveRouter({ prisma, env, mailer }: LeaveRouterDeps): Router {
  const router = Router();

  router.use(authenticate(env), requirePasswordChanged);

  router.post(
    '/preview',
    validate({ body: previewLeaveDurationSchema }),
    asyncHandler(async (req, res) => {
      const actor = requireAuth(req);
      const input = body<PreviewLeaveDurationInput>(req);
      const userId = input.userId ?? actor.userId;
      if (userId !== actor.userId) await assertCanAccessUser(prisma, actor, userId);
      res.json(
        await previewLeave(prisma, userId, input.leaveTypeId, {
          unit: input.unit,
          startDate: input.startDate,
          ...(input.endDate !== undefined ? { endDate: input.endDate } : {}),
          ...(input.startTime !== undefined ? { startTime: input.startTime } : {}),
          ...(input.endTime !== undefined ? { endTime: input.endTime } : {}),
        }),
      );
    }),
  );

  router.post(
    '/',
    validate({ body: createLeaveRequestSchema }),
    asyncHandler(async (req, res) => {
      const actor = requireAuth(req);
      const input = body<CreateLeaveRequestInput>(req);
      const request = await createLeaveRequest(prisma, {
        userId: actor.userId,
        leaveTypeId: input.leaveTypeId,
        unit: input.unit,
        startDate: input.startDate,
        ...(input.endDate !== undefined ? { endDate: input.endDate } : {}),
        ...(input.startTime !== undefined ? { startTime: input.startTime } : {}),
        ...(input.endTime !== undefined ? { endTime: input.endTime } : {}),
        reason: input.reason,
        ...(input.deputyId ? { deputyId: input.deputyId } : {}),
        ...(input.attachmentId ? { attachmentId: input.attachmentId } : {}),
      });
      await notifyFirstStep(prisma, env, mailer, RequestType.LEAVE, request.id);
      if (request.deputyId) await sendDeputyInvitation(prisma, env, mailer, request.id);
      res.status(201).json({ request: toLeaveDetail(await loadFull(prisma, request.id)) });
    }),
  );

  /** 管理者代為建立。可略過提前申請天數限制，原因必填。 */
  router.post(
    '/for-user',
    requireRole('admin'),
    validate({ body: createLeaveRequestForUserSchema }),
    asyncHandler(async (req, res) => {
      const actor = requireAuth(req);
      const input = body<CreateLeaveRequestForUserInput>(req);
      const request = await createLeaveRequest(prisma, {
        userId: input.userId,
        leaveTypeId: input.leaveTypeId,
        unit: input.unit,
        startDate: input.startDate,
        ...(input.endDate !== undefined ? { endDate: input.endDate } : {}),
        ...(input.startTime !== undefined ? { startTime: input.startTime } : {}),
        ...(input.endTime !== undefined ? { endTime: input.endTime } : {}),
        reason: input.reason,
        ...(input.deputyId ? { deputyId: input.deputyId } : {}),
        ...(input.attachmentId ? { attachmentId: input.attachmentId } : {}),
        createdByAdminId: actor.userId,
        adminReason: input.adminReason,
      });
      await notifyFirstStep(prisma, env, mailer, RequestType.LEAVE, request.id);
      if (request.deputyId) await sendDeputyInvitation(prisma, env, mailer, request.id);
      res.status(201).json({ request: toLeaveDetail(await loadFull(prisma, request.id)) });
    }),
  );

  router.get(
    '/',
    validate({ query: listLeaveRequestsQuerySchema }),
    asyncHandler(async (req, res) => {
      const actor = requireAuth(req);
      const q = query<ListLeaveRequestsQuery>(req);
      if (q.userId) await assertCanAccessUser(prisma, actor, q.userId);

      const where: Prisma.LeaveRequestWhereInput = {
        ...(q.userId ? { userId: q.userId } : await visibleUserFilter(prisma, actor)),
        ...(q.leaveTypeId ? { leaveTypeId: q.leaveTypeId } : {}),
        ...(q.status ? { status: q.status } : {}),
        ...(q.departmentId ? { user: { departmentId: q.departmentId } } : {}),
        ...(q.from ? { endAt: { gte: fromBusinessDate(q.from) } } : {}),
        ...(q.to
          ? { startAt: { lte: new Date(fromBusinessDate(q.to).getTime() + 24 * 60 * 60_000) } }
          : {}),
      };
      const [items, total] = await Promise.all([
        prisma.leaveRequest.findMany({
          where,
          include: leaveInclude,
          orderBy: { createdAt: 'desc' },
          skip: (q.page - 1) * q.pageSize,
          take: q.pageSize,
        }),
        prisma.leaveRequest.count({ where }),
      ]);
      res.json({ items: items.map(toLeaveDetail), page: q.page, pageSize: q.pageSize, total });
    }),
  );

  router.get(
    '/:id',
    validate({ params: idParams }),
    asyncHandler(async (req, res) => {
      const actor = requireAuth(req);
      const { id } = params<{ id: string }>(req);
      const request = await prisma.leaveRequest.findUnique({
        where: { id },
        include: leaveInclude,
      });
      if (!request) throw new AppError(ErrorCode.NOT_FOUND);
      // 代理人也可檢視自己被指定的假單
      if (request.deputyId !== actor.userId)
        await assertCanAccessUser(prisma, actor, request.userId);

      res.json({
        request: toLeaveDetail(request),
        approvalHistory: await loadApprovalHistory(prisma, 'leave', id),
      });
    }),
  );

  router.post(
    '/:id/cancel',
    validate({ params: idParams, body: cancelLeaveRequestSchema }),
    asyncHandler(async (req, res) => {
      const actor = requireAuth(req);
      const { id } = params<{ id: string }>(req);
      const { reason } = body<{ reason?: string }>(req);
      const request = await prisma.leaveRequest.findUnique({ where: { id } });
      if (!request) throw new AppError(ErrorCode.NOT_FOUND);

      await cancelLeaveRequest(
        prisma,
        request,
        { userId: actor.userId, isAdmin: actor.role === Role.ADMIN },
        reason,
      );
      res.json({ request: toLeaveDetail(await loadFull(prisma, id)) });
    }),
  );

  return router;
}
