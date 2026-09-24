import {
  MissingPunchSide,
  RequestType,
  cancelMissingPunchRequestSchema,
  createMissingPunchRequestSchema,
  listMissingPunchRequestsQuerySchema,
  type CancelMissingPunchRequestInput,
  type CreateMissingPunchRequestInput,
  type ListMissingPunchRequestsQuery,
  type MissingPunchRequestDetail,
  type PaginatedResult,
} from '@ams/shared';
import type { MissingPunchRequest, Prisma, PrismaClient } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import type { Env } from '../../config/env';
import { businessDateToString, fromBusinessDate } from '../../lib/datetime';
import { authenticate, requireAuth, requirePasswordChanged } from '../../middleware/auth';
import { asyncHandler } from '../../middleware/error';
import { body, params, query, validate } from '../../middleware/validate';
import { notifyPendingApprover } from '../approval/notify.service';
import { loadApprovalHistory } from '../leave/leave.routes';
import type { MailPort } from '../mail/mail-port';
import { assertCanAccessUser, visibleUserFilter } from '../users/visibility.service';
import {
  cancelMissingPunchRequest,
  createMissingPunchRequest,
  getMissingPunchQuota,
} from './missing-punch.service';

export interface MissingPunchRouterDeps {
  prisma: PrismaClient;
  env: Env;
  mailer: MailPort;
}

const idParams = z.object({ id: z.string().uuid() });

const missingPunchInclude = {
  user: { select: { name: true, department: { select: { name: true } } } },
} satisfies Prisma.MissingPunchRequestInclude;

type MissingPunchWithUser = MissingPunchRequest & {
  user: { name: string; department: { name: string } | null };
};

function toDetail(r: MissingPunchWithUser): MissingPunchRequestDetail {
  return {
    id: r.id,
    userId: r.userId,
    userName: r.user.name,
    departmentName: r.user.department?.name ?? null,
    workDate: businessDateToString(r.workDate),
    side: r.side as MissingPunchSide,
    punchAt: r.punchAt.toISOString(),
    reason: r.reason,
    status: r.status as MissingPunchRequestDetail['status'],
    closeReason: r.closeReason,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

export function createMissingPunchRouter({ prisma, env, mailer }: MissingPunchRouterDeps): Router {
  const router = Router();
  const loadFull = (id: string) =>
    prisma.missingPunchRequest.findUniqueOrThrow({ where: { id }, include: missingPunchInclude });

  router.use(authenticate(env), requirePasswordChanged);

  /** 送出前查詢規則與剩餘次數，供前端決定是否顯示時刻欄位。 */
  router.get(
    '/quota',
    validate({
      query: z.object({
        workDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        side: z.nativeEnum(MissingPunchSide),
      }),
    }),
    asyncHandler(async (req, res) => {
      const actor = requireAuth(req);
      const { workDate, side } = query<{ workDate: string; side: MissingPunchSide }>(req);
      res.json(await getMissingPunchQuota(prisma, actor.userId, workDate, side));
    }),
  );

  router.post(
    '/',
    validate({ body: createMissingPunchRequestSchema }),
    asyncHandler(async (req, res) => {
      const actor = requireAuth(req);
      const input = body<CreateMissingPunchRequestInput>(req);

      const request = await createMissingPunchRequest(prisma, {
        userId: actor.userId,
        workDate: input.workDate,
        side: input.side,
        ...(input.punchTime !== undefined ? { punchTime: input.punchTime } : {}),
        reason: input.reason,
      });

      const first = await prisma.approvalStep.findFirst({
        where: { requestType: RequestType.MISSING_PUNCH, requestId: request.id, stepOrder: 1 },
        select: { approverId: true },
      });
      if (first) {
        await notifyPendingApprover(
          prisma,
          env,
          mailer,
          RequestType.MISSING_PUNCH,
          request.id,
          first.approverId,
        );
      }

      res.status(201).json({ request: toDetail(await loadFull(request.id)) });
    }),
  );

  router.get(
    '/',
    validate({ query: listMissingPunchRequestsQuerySchema }),
    asyncHandler(async (req, res) => {
      const actor = requireAuth(req);
      const q = query<ListMissingPunchRequestsQuery>(req);
      if (q.userId) await assertCanAccessUser(prisma, actor, q.userId);

      const where: Prisma.MissingPunchRequestWhereInput = {
        // 未指定使用者時只看自己；指定他人時已先經可視範圍檢查
        ...(q.userId ? { userId: q.userId } : await visibleUserFilter(prisma, actor)),
        ...(q.departmentId ? { user: { departmentId: q.departmentId } } : {}),
        ...(q.status ? { status: q.status } : {}),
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
        prisma.missingPunchRequest.findMany({
          where,
          include: missingPunchInclude,
          orderBy: { createdAt: 'desc' },
          skip: (q.page - 1) * q.pageSize,
          take: q.pageSize,
        }),
        prisma.missingPunchRequest.count({ where }),
      ]);

      const result: PaginatedResult<MissingPunchRequestDetail> = {
        items: items.map(toDetail),
        page: q.page,
        pageSize: q.pageSize,
        total,
      };
      res.json(result);
    }),
  );

  router.get(
    '/:id',
    validate({ params: idParams }),
    asyncHandler(async (req, res) => {
      const actor = requireAuth(req);
      const { id } = params<{ id: string }>(req);
      const request = await loadFull(id);
      await assertCanAccessUser(prisma, actor, request.userId);

      res.json({
        request: toDetail(request),
        approvalHistory: await loadApprovalHistory(prisma, RequestType.MISSING_PUNCH, id),
      });
    }),
  );

  router.post(
    '/:id/cancel',
    validate({ params: idParams, body: cancelMissingPunchRequestSchema }),
    asyncHandler(async (req, res) => {
      const actor = requireAuth(req);
      const { id } = params<{ id: string }>(req);
      const { reason } = body<CancelMissingPunchRequestInput>(req);

      await cancelMissingPunchRequest(prisma, id, actor.userId, reason);
      res.json({ request: toDetail(await loadFull(id)) });
    }),
  );

  return router;
}
