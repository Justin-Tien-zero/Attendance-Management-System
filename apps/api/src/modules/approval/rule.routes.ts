import {
  ErrorCode,
  approvalFlowRuleSchema,
  updateApprovalFlowRuleSchema,
  type ApprovalFlowRuleDetail,
  type ApprovalFlowRuleInput,
  type UpdateApprovalFlowRuleInput,
} from '@ams/shared';
import type { ApprovalFlowRule, PrismaClient } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import type { Env } from '../../config/env';
import { AppError } from '../../lib/app-error';
import { authenticate, requirePasswordChanged, requireRole } from '../../middleware/auth';
import { asyncHandler } from '../../middleware/error';
import { body, params, validate } from '../../middleware/validate';

export interface RuleRouterDeps {
  prisma: PrismaClient;
  env: Env;
}

const idParams = z.object({ id: z.string().uuid() });

async function toDetail(
  prisma: PrismaClient,
  r: ApprovalFlowRule,
): Promise<ApprovalFlowRuleDetail> {
  const [leaveType, department] = await Promise.all([
    r.leaveTypeId
      ? prisma.leaveType.findUnique({ where: { id: r.leaveTypeId }, select: { code: true } })
      : null,
    r.departmentId
      ? prisma.department.findUnique({ where: { id: r.departmentId }, select: { name: true } })
      : null,
  ]);
  return {
    id: r.id,
    name: r.name,
    requestType: r.requestType as ApprovalFlowRuleDetail['requestType'],
    leaveTypeId: r.leaveTypeId,
    leaveTypeCode: leaveType?.code ?? null,
    departmentId: r.departmentId,
    departmentName: department?.name ?? null,
    minMinutes: r.minMinutes,
    maxMinutes: r.maxMinutes,
    requiredSteps: r.requiredSteps,
    isDefault: r.isDefault,
  };
}

export function createRuleRouter({ prisma, env }: RuleRouterDeps): Router {
  const router = Router();

  router.use(authenticate(env), requirePasswordChanged, requireRole('admin'));

  router.get(
    '/',
    asyncHandler(async (_req, res) => {
      const rules = await prisma.approvalFlowRule.findMany({
        orderBy: [{ requestType: 'asc' }, { isDefault: 'desc' }, { createdAt: 'asc' }],
      });
      res.json({ items: await Promise.all(rules.map((r) => toDetail(prisma, r))) });
    }),
  );

  router.post(
    '/',
    validate({ body: approvalFlowRuleSchema }),
    asyncHandler(async (req, res) => {
      const input = body<ApprovalFlowRuleInput>(req);
      const rule = await prisma.approvalFlowRule.create({
        data: {
          name: input.name,
          requestType: input.requestType,
          leaveTypeId: input.leaveTypeId ?? null,
          departmentId: input.departmentId ?? null,
          minMinutes: input.minMinutes ?? null,
          maxMinutes: input.maxMinutes ?? null,
          requiredSteps: input.requiredSteps,
          isDefault: false,
        },
      });
      res.status(201).json({ rule: await toDetail(prisma, rule) });
    }),
  );

  /** 修改規則。預設規則只允許改名稱與關卡數，範圍與區間必須維持不限。 */
  router.patch(
    '/:id',
    validate({ params: idParams, body: updateApprovalFlowRuleSchema }),
    asyncHandler(async (req, res) => {
      const { id } = params<{ id: string }>(req);
      const input = body<UpdateApprovalFlowRuleInput>(req);
      const existing = await prisma.approvalFlowRule.findUnique({ where: { id } });
      if (!existing) throw new AppError(ErrorCode.NOT_FOUND);

      const narrowsDefault =
        existing.isDefault &&
        (input.leaveTypeId != null ||
          input.departmentId != null ||
          input.minMinutes != null ||
          input.maxMinutes != null);
      if (narrowsDefault) throw new AppError(ErrorCode.DEFAULT_APPROVAL_RULE_PROTECTED);

      const scoped = !existing.isDefault;
      const rule = await prisma.approvalFlowRule.update({
        where: { id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.requiredSteps !== undefined ? { requiredSteps: input.requiredSteps } : {}),
          ...(scoped && input.leaveTypeId !== undefined ? { leaveTypeId: input.leaveTypeId } : {}),
          ...(scoped && input.departmentId !== undefined
            ? { departmentId: input.departmentId }
            : {}),
          ...(scoped && input.minMinutes !== undefined ? { minMinutes: input.minMinutes } : {}),
          ...(scoped && input.maxMinutes !== undefined ? { maxMinutes: input.maxMinutes } : {}),
        },
      });
      res.json({ rule: await toDetail(prisma, rule) });
    }),
  );

  router.delete(
    '/:id',
    validate({ params: idParams }),
    asyncHandler(async (req, res) => {
      const { id } = params<{ id: string }>(req);
      const existing = await prisma.approvalFlowRule.findUnique({ where: { id } });
      if (!existing) throw new AppError(ErrorCode.NOT_FOUND);
      if (existing.isDefault) throw new AppError(ErrorCode.DEFAULT_APPROVAL_RULE_PROTECTED);

      await prisma.approvalFlowRule.delete({ where: { id } });
      res.status(204).end();
    }),
  );

  return router;
}
