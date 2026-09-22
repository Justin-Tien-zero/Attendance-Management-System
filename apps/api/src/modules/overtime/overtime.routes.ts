import {
  ErrorCode,
  RequestType,
  createOvertimeRequestSchema,
  listOvertimeRequestsQuerySchema,
  revokeOvertimeRequestSchema,
  type CreateOvertimeRequestInput,
  type ListOvertimeRequestsQuery,
  type OvertimeRequestDetail,
  type RevokeOvertimeRequestInput,
} from '@ams/shared';
import type { OvertimeRequest, Prisma, PrismaClient } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import type { Env } from '../../config/env';
import { AppError } from '../../lib/app-error';
import { businessDateToString, fromBusinessDate } from '../../lib/datetime';
import {
  authenticate,
  requireAuth,
  requirePasswordChanged,
  requireRole,
} from '../../middleware/auth';
import { asyncHandler } from '../../middleware/error';
import { body, params, query, validate } from '../../middleware/validate';
import { notifyPendingApprover } from '../approval/notify.service';
import { loadApprovalHistory } from '../leave/leave.routes';
import type { MailPort } from '../mail/mail-port';
import { assertCanAccessUser, visibleUserFilter } from '../users/visibility.service';
import {
  cancelOvertimeRequest,
  createOvertimeRequest,
  revokeOvertimeRequest,
} from './overtime.service';

export interface OvertimeRouterDeps {
  prisma: PrismaClient;
  env: Env;
  mailer: MailPort;
}

const idParams = z.object({ id: z.string().uuid() });

export const overtimeInclude = {
  user: { select: { name: true, department: { select: { name: true } } } },
  compOffBalance: { select: { id: true } },
} satisfies Prisma.OvertimeRequestInclude;

type OvertimeWithRelations = OvertimeRequest & {
  user: { name: string; department: { name: string } | null };
  compOffBalance: { id: string } | null;
};

export function toOvertimeDetail(r: OvertimeWithRelations): OvertimeRequestDetail {
  return {
    id: r.id,
    userId: r.userId,
    userName: r.user.name,
    departmentName: r.user.department?.name ?? null,
    workDate: businessDateToString(r.workDate),
    startAt: r.startAt.toISOString(),
    endAt: r.endAt.toISOString(),
    requestedMinutes: r.requestedMinutes,
    approvedMinutes: r.approvedMinutes,
    compensationType: r.compensationType as OvertimeRequestDetail['compensationType'],
    reason: r.reason,
    status: r.status as OvertimeRequestDetail['status'],
    compOffBalanceId: r.compOffBalance?.id ?? null,
    revokedReason: r.revokedReason,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

export function createOvertimeRouter({ prisma, env, mailer }: OvertimeRouterDeps): Router {
  const router = Router();
  const loadFull = (id: string) =>
    prisma.overtimeRequest.findUniqueOrThrow({ where: { id }, include: overtimeInclude });

  router.use(authenticate(env), requirePasswordChanged);

  router.post(
    '/',
    validate({ body: createOvertimeRequestSchema }),
    asyncHandler(async (req, res) => {
      const actor = requireAuth(req);
      const input = body<CreateOvertimeRequestInput>(req);
      const request = await createOvertimeRequest(prisma, {
        userId: actor.userId,
        startAt: new Date(input.startAt),
        endAt: new Date(input.endAt),
        reason: input.reason,
        compensationType: input.compensationType,
      });
      const first = await prisma.approvalStep.findFirst({
        where: { requestType: RequestType.OVERTIME, requestId: request.id, stepOrder: 1 },
        select: { approverId: true },
      });
      if (first) {
        await notifyPendingApprover(
          prisma,
          env,
          mailer,
          RequestType.OVERTIME,
          request.id,
          first.approverId,
        );
      }
      res.status(201).json({ request: toOvertimeDetail(await loadFull(request.id)) });
    }),
  );

  router.get(
    '/',
    validate({ query: listOvertimeRequestsQuerySchema }),
    asyncHandler(async (req, res) => {
      const actor = requireAuth(req);
      const q = query<ListOvertimeRequestsQuery>(req);
      if (q.userId) await assertCanAccessUser(prisma, actor, q.userId);

      const where: Prisma.OvertimeRequestWhereInput = {
        ...(q.userId ? { userId: q.userId } : await visibleUserFilter(prisma, actor)),
        ...(q.status ? { status: q.status } : {}),
        ...(q.compensationType ? { compensationType: q.compensationType } : {}),
        ...(q.departmentId ? { user: { departmentId: q.departmentId } } : {}),
        ...(q.from || q.to
          ? {
              workDate: {
                ...(q.from ? { gte: fromBusinessDate(q.from) } : {}),
                ...(q.to ? { lte: fromBusinessDate(q.to) } : {}),
              },
            }
          : {}),
      };
      const [items, total] = await Promise.all([
        prisma.overtimeRequest.findMany({
          where,
          include: overtimeInclude,
          orderBy: { createdAt: 'desc' },
          skip: (q.page - 1) * q.pageSize,
          take: q.pageSize,
        }),
        prisma.overtimeRequest.count({ where }),
      ]);
      res.json({ items: items.map(toOvertimeDetail), page: q.page, pageSize: q.pageSize, total });
    }),
  );

  router.get(
    '/:id',
    validate({ params: idParams }),
    asyncHandler(async (req, res) => {
      const actor = requireAuth(req);
      const { id } = params<{ id: string }>(req);
      const request = await prisma.overtimeRequest.findUnique({
        where: { id },
        include: overtimeInclude,
      });
      if (!request) throw new AppError(ErrorCode.NOT_FOUND);
      await assertCanAccessUser(prisma, actor, request.userId);

      res.json({
        request: toOvertimeDetail(request),
        approvalHistory: await loadApprovalHistory(prisma, 'overtime', id),
      });
    }),
  );

  router.post(
    '/:id/cancel',
    validate({ params: idParams }),
    asyncHandler(async (req, res) => {
      const actor = requireAuth(req);
      const { id } = params<{ id: string }>(req);
      const request = await prisma.overtimeRequest.findUnique({ where: { id } });
      if (!request) throw new AppError(ErrorCode.NOT_FOUND);
      await cancelOvertimeRequest(prisma, request, actor.userId);
      res.json({ request: toOvertimeDetail(await loadFull(id)) });
    }),
  );

  router.post(
    '/:id/revoke',
    requireRole('admin'),
    validate({ params: idParams, body: revokeOvertimeRequestSchema }),
    asyncHandler(async (req, res) => {
      const actor = requireAuth(req);
      const { id } = params<{ id: string }>(req);
      const { reason } = body<RevokeOvertimeRequestInput>(req);
      const request = await prisma.overtimeRequest.findUnique({ where: { id } });
      if (!request) throw new AppError(ErrorCode.NOT_FOUND);
      await revokeOvertimeRequest(prisma, request, actor.userId, reason);
      res.json({ request: toOvertimeDetail(await loadFull(id)) });
    }),
  );

  return router;
}
