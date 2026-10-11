import { dispatch } from '../mail/dispatch';
import {
  AuditAction,
  DeputyStatus,
  ErrorCode,
  RequestStatus,
  Role,
  changeDeputySchema,
  respondToDeputySchema,
  type ChangeDeputyInput,
  type DeputyAssignmentDetail,
  type Locale,
  type RespondToDeputyInput,
} from '@ams/shared';
import type { PrismaClient } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import type { Env } from '../../config/env';
import { AppError } from '../../lib/app-error';
import { formatDateTime } from '../../lib/datetime';
import { authenticate, requireAuth, requirePasswordChanged } from '../../middleware/auth';
import { asyncHandler } from '../../middleware/error';
import { body, params, validate } from '../../middleware/validate';
import { validateDeputy } from '../leave/leave.service';
import type { MailPort } from '../mail/mail-port';

export interface DeputyRouterDeps {
  prisma: PrismaClient;
  env: Env;
  mailer: MailPort;
}

const idParams = z.object({ id: z.string().uuid() });
const OPEN_STATUSES = [RequestStatus.PENDING, RequestStatus.APPROVED] as string[];

const deputyInclude = {
  user: { select: { name: true, email: true, locale: true } },
  deputy: { select: { name: true, email: true, locale: true } },
} as const;

/** 寄出代理邀請給代理人。 */
export async function sendDeputyInvitation(
  prisma: PrismaClient,
  env: Env,
  mailer: MailPort,
  leaveRequestId: string,
): Promise<void> {
  const r = await prisma.leaveRequest.findUnique({
    where: { id: leaveRequestId },
    include: deputyInclude,
  });
  if (!r?.deputy) return;
  const locale = r.deputy.locale as Locale;
  dispatch(mailer, {
    to: r.deputy.email,
    locale,
    template: 'deputy_invitation',
    data: {
      deputyName: r.deputy.name,
      requesterName: r.user.name,
      period: formatDateTime(r.startAt, locale) + ' - ' + formatDateTime(r.endAt, locale),
      respondUrl: env.APP_BASE_URL + '/deputies/' + r.id,
    },
    relatedRequestType: 'leave',
    relatedRequestId: r.id,
  });
}

export function createDeputyRouter({ prisma, env, mailer }: DeputyRouterDeps): Router {
  const router = Router();

  router.use(authenticate(env), requirePasswordChanged);

  /** 與自己相關的代理紀錄：我指定他人的、他人指定我的。 */
  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const { userId } = requireAuth(req);
      const rows = await prisma.leaveRequest.findMany({
        where: {
          deputyId: { not: null },
          OR: [{ userId }, { deputyId: userId }],
          status: { in: OPEN_STATUSES },
        },
        include: deputyInclude,
        orderBy: { startAt: 'desc' },
      });
      const items: DeputyAssignmentDetail[] = rows.map((r) => ({
        leaveRequestId: r.id,
        requesterId: r.userId,
        requesterName: r.user.name,
        deputyId: r.deputyId!,
        deputyName: r.deputy?.name ?? '',
        startAt: r.startAt.toISOString(),
        endAt: r.endAt.toISOString(),
        status: r.deputyStatus as DeputyStatus,
        rejectionReason: r.deputyRejectionReason,
        respondedAt: r.deputyRespondedAt?.toISOString() ?? null,
      }));
      res.json({
        assignedToMe: items.filter((i) => i.deputyId === userId),
        assignedByMe: items.filter((i) => i.requesterId === userId),
      });
    }),
  );

  /** 代理人接受或拒絕。拒絕需填原因，並通知申請人。 */
  router.post(
    '/:id/respond',
    validate({ params: idParams, body: respondToDeputySchema }),
    asyncHandler(async (req, res) => {
      const actor = requireAuth(req);
      const { id } = params<{ id: string }>(req);
      const input = body<RespondToDeputyInput>(req);

      const r = await prisma.leaveRequest.findUnique({ where: { id }, include: deputyInclude });
      if (!r || !r.deputyId) throw new AppError(ErrorCode.NOT_FOUND);
      if (r.deputyId !== actor.userId) throw new AppError(ErrorCode.FORBIDDEN);
      if (!input.accept && !input.reason) {
        throw new AppError(ErrorCode.DEPUTY_REJECTION_REASON_REQUIRED);
      }
      if (!OPEN_STATUSES.includes(r.status)) {
        throw new AppError(ErrorCode.REQUEST_ALREADY_CLOSED, { params: { status: r.status } });
      }

      const updated = await prisma.leaveRequest.update({
        where: { id },
        data: {
          deputyStatus: input.accept ? DeputyStatus.ACCEPTED : DeputyStatus.REJECTED,
          deputyRejectionReason: input.accept ? null : (input.reason ?? null),
          deputyRespondedAt: new Date(),
        },
      });

      const locale = r.user.locale as Locale;
      dispatch(mailer, {
        to: r.user.email,
        locale,
        template: 'deputy_response',
        data: {
          requesterName: r.user.name,
          deputyName: r.deputy?.name ?? '',
          accepted: input.accept,
          reason: input.accept ? null : (input.reason ?? null),
          requestUrl: env.APP_BASE_URL + '/leaves/' + r.id,
        },
        relatedRequestType: 'leave',
        relatedRequestId: r.id,
      });

      res.json({ deputyStatus: updated.deputyStatus });
    }),
  );

  /** 更換代理人。已核准的假單只有管理者可換且需填原因。 */
  router.post(
    '/:id/change',
    validate({ params: idParams, body: changeDeputySchema }),
    asyncHandler(async (req, res) => {
      const actor = requireAuth(req);
      const { id } = params<{ id: string }>(req);
      const input = body<ChangeDeputyInput>(req);
      const isAdmin = actor.role === Role.ADMIN;

      const r = await prisma.leaveRequest.findUnique({ where: { id } });
      if (!r) throw new AppError(ErrorCode.NOT_FOUND);
      if (r.userId !== actor.userId && !isAdmin) throw new AppError(ErrorCode.FORBIDDEN);
      if (r.status === RequestStatus.APPROVED) {
        if (!isAdmin) throw new AppError(ErrorCode.DEPUTY_CHANGE_REQUIRES_ADMIN);
        if (!input.adminReason) throw new AppError(ErrorCode.ADJUSTMENT_REASON_REQUIRED);
      } else if (r.status !== RequestStatus.PENDING) {
        throw new AppError(ErrorCode.REQUEST_ALREADY_CLOSED, { params: { status: r.status } });
      }

      await validateDeputy(prisma, r.userId, input.deputyId, r.totalMinutes);

      await prisma.$transaction(async (tx) => {
        await tx.leaveRequest.update({
          where: { id },
          data: {
            deputyId: input.deputyId,
            deputyStatus: DeputyStatus.PENDING,
            deputyRejectionReason: null,
            deputyRespondedAt: null,
          },
        });
        if (isAdmin && r.userId !== actor.userId) {
          await tx.auditLog.create({
            data: {
              actorId: actor.userId,
              action: AuditAction.DEPUTY_CHANGED_BY_ADMIN,
              entityType: 'leave_request',
              entityId: id,
              before: { deputyId: r.deputyId },
              after: { deputyId: input.deputyId },
              reason: input.adminReason ?? null,
            },
          });
        }
      });

      await sendDeputyInvitation(prisma, env, mailer, id);
      res.json({ deputyId: input.deputyId, deputyStatus: DeputyStatus.PENDING });
    }),
  );

  return router;
}
