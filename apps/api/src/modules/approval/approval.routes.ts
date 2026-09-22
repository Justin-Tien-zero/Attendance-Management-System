import {
  ApprovalStepStatus,
  AuditAction,
  ErrorCode,
  approveSchema,
  batchApproveSchema,
  listPendingApprovalsQuerySchema,
  reassignApproverSchema,
  rejectSchema,
  type ApproveInput,
  type BatchApproveInput,
  type BatchApproveResult,
  type ListPendingApprovalsQuery,
  type ReassignApproverInput,
  type RejectInput,
} from '@ams/shared';
import type { PrismaClient } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import type { Env } from '../../config/env';
import { AppError } from '../../lib/app-error';
import {
  authenticate,
  requireAuth,
  requirePasswordChanged,
  requireRole,
} from '../../middleware/auth';
import { asyncHandler } from '../../middleware/error';
import { body, params, query, validate } from '../../middleware/validate';
import type { MailPort } from '../mail/mail-port';
import { approveStep, rejectStep } from './approval.service';
import { notifyAfterAction, notifyPendingApprover } from './notify.service';
import { countPendingApprovals, listPendingApprovals } from './pending.service';

export interface ApprovalRouterDeps {
  prisma: PrismaClient;
  env: Env;
  mailer: MailPort;
}

const idParams = z.object({ id: z.string().uuid() });

export function createApprovalRouter({ prisma, env, mailer }: ApprovalRouterDeps): Router {
  const router = Router();

  router.use(authenticate(env), requirePasswordChanged);

  router.get(
    '/pending',
    validate({ query: listPendingApprovalsQuerySchema }),
    asyncHandler(async (req, res) => {
      const actor = requireAuth(req);
      const q = query<ListPendingApprovalsQuery>(req);
      const { items, total } = await listPendingApprovals(prisma, actor.userId, q);
      res.json({ items, page: q.page, pageSize: q.pageSize, total });
    }),
  );

  router.get(
    '/pending/count',
    asyncHandler(async (req, res) => {
      const actor = requireAuth(req);
      res.json({ count: await countPendingApprovals(prisma, actor.userId) });
    }),
  );

  router.post(
    '/steps/:id/approve',
    validate({ params: idParams, body: approveSchema }),
    asyncHandler(async (req, res) => {
      const actor = requireAuth(req);
      const { id } = params<{ id: string }>(req);
      const input = body<ApproveInput>(req);

      const result = await approveStep(prisma, {
        stepId: id,
        actorId: actor.userId,
        ...(input.comment ? { comment: input.comment } : {}),
        ...(input.approvedMinutes !== undefined ? { approvedMinutes: input.approvedMinutes } : {}),
      });

      // 交易已提交，通知失敗不影響簽核結果
      const me = await prisma.user.findUniqueOrThrow({ where: { id: actor.userId } });
      await notifyAfterAction(prisma, env, mailer, result, me.name);

      res.json({ finalized: result.finalized, requestStatus: result.requestStatus, stepId: id });
    }),
  );

  router.post(
    '/steps/:id/reject',
    validate({ params: idParams, body: rejectSchema }),
    asyncHandler(async (req, res) => {
      const actor = requireAuth(req);
      const { id } = params<{ id: string }>(req);
      const { comment } = body<RejectInput>(req);

      const result = await rejectStep(prisma, { stepId: id, actorId: actor.userId, comment });
      const me = await prisma.user.findUniqueOrThrow({ where: { id: actor.userId } });
      await notifyAfterAction(prisma, env, mailer, result, me.name);

      res.json({ finalized: true, requestStatus: result.requestStatus, stepId: id });
    }),
  );

  /** 批次核准：逐筆獨立處理，一筆失敗不影響其餘。 */
  router.post(
    '/batch-approve',
    validate({ body: batchApproveSchema }),
    asyncHandler(async (req, res) => {
      const actor = requireAuth(req);
      const input = body<BatchApproveInput>(req);
      const me = await prisma.user.findUniqueOrThrow({ where: { id: actor.userId } });

      const result: BatchApproveResult = { succeeded: [], failed: [] };
      for (const stepId of input.stepIds) {
        try {
          const r = await approveStep(prisma, {
            stepId,
            actorId: actor.userId,
            ...(input.comment ? { comment: input.comment } : {}),
          });
          result.succeeded.push(stepId);
          await notifyAfterAction(prisma, env, mailer, r, me.name);
        } catch (error) {
          if (error instanceof AppError) {
            result.failed.push({
              stepId,
              code: error.code,
              ...(error.params ? { params: error.params } : {}),
            });
          } else {
            result.failed.push({ stepId, code: ErrorCode.INTERNAL_ERROR });
          }
        }
      }
      res.json(result);
    }),
  );

  /** 管理者改派待簽關卡的簽核人。 */
  router.post(
    '/steps/:id/reassign',
    requireRole('admin'),
    validate({ params: idParams, body: reassignApproverSchema }),
    asyncHandler(async (req, res) => {
      const actor = requireAuth(req);
      const { id } = params<{ id: string }>(req);
      const input = body<ReassignApproverInput>(req);

      const step = await prisma.approvalStep.findUnique({ where: { id } });
      if (!step) throw new AppError(ErrorCode.NOT_FOUND);
      if (
        ![ApprovalStepStatus.PENDING, ApprovalStepStatus.WAITING].includes(step.status as never)
      ) {
        throw new AppError(ErrorCode.APPROVAL_STEP_NOT_ACTIVE, { params: { status: step.status } });
      }
      const target = await prisma.user.findUnique({ where: { id: input.approverId } });
      if (!target || target.status !== 'active')
        throw new AppError(ErrorCode.NOT_FOUND, { params: { field: 'approverId' } });

      await prisma.$transaction([
        prisma.approvalStep.update({
          where: { id },
          data: { approverId: input.approverId, reassignedFromId: step.approverId },
        }),
        prisma.auditLog.create({
          data: {
            actorId: actor.userId,
            action: AuditAction.APPROVER_REASSIGNED,
            entityType: 'approval_step',
            entityId: id,
            before: { approverId: step.approverId },
            after: { approverId: input.approverId },
            reason: input.reason,
          },
        }),
      ]);

      if (step.status === ApprovalStepStatus.PENDING) {
        await notifyPendingApprover(
          prisma,
          env,
          mailer,
          step.requestType as never,
          step.requestId,
          input.approverId,
        );
      }
      res.json({ stepId: id, approverId: input.approverId });
    }),
  );

  return router;
}
