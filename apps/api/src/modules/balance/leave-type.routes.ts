import {
  ErrorCode,
  createLeaveTypeSchema,
  updateLeaveTypeSchema,
  type CreateLeaveTypeInput,
  type LeaveTypeDetail,
  type UpdateLeaveTypeInput,
} from '@ams/shared';
import type { LeaveType, PrismaClient } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import type { Env } from '../../config/env';
import { AppError } from '../../lib/app-error';
import { authenticate, requirePasswordChanged, requireRole } from '../../middleware/auth';
import { asyncHandler } from '../../middleware/error';
import { body, params, validate } from '../../middleware/validate';

export interface LeaveTypeRouterDeps {
  prisma: PrismaClient;
  env: Env;
}

const idParams = z.object({ id: z.string().uuid() });

function toDetail(t: LeaveType): LeaveTypeDetail {
  return {
    id: t.id,
    code: t.code,
    isSystem: t.isSystem,
    isActive: t.isActive,
    deductsBalance: t.deductsBalance,
    requiresAttachment: t.requiresAttachment,
    minimumUnitMinutes: t.minimumUnitMinutes,
    minimumLeaveMinutes: t.minimumLeaveMinutes,
    allowedUnits: t.allowedUnits as LeaveTypeDetail['allowedUnits'],
    requiredDaysInAdvance: t.requiredDaysInAdvance,
    customName: t.customName,
  };
}

/** 假別是否已被任何假單使用。已使用者不可刪除，只能停用。 */
async function isInUse(prisma: PrismaClient, leaveTypeId: string): Promise<boolean> {
  const count = await prisma.leaveRequest.count({ where: { leaveTypeId } });
  return count > 0;
}

export function createLeaveTypeRouter({ prisma, env }: LeaveTypeRouterDeps): Router {
  const router = Router();

  router.use(authenticate(env), requirePasswordChanged);

  // 假別清單是申請請假時的選項來源，所有已登入者皆可讀取
  router.get(
    '/',
    asyncHandler(async (_req, res) => {
      const types = await prisma.leaveType.findMany({ orderBy: { createdAt: 'asc' } });
      res.json({ items: types.map(toDetail) });
    }),
  );

  router.use(requireRole('admin'));

  router.post(
    '/',
    validate({ body: createLeaveTypeSchema }),
    asyncHandler(async (req, res) => {
      const input = body<CreateLeaveTypeInput>(req);
      const existing = await prisma.leaveType.findUnique({ where: { code: input.code } });
      if (existing)
        throw new AppError(ErrorCode.VALIDATION_FAILED, {
          fields: [{ field: 'code', code: 'duplicate' }],
        });

      const type = await prisma.leaveType.create({
        data: { ...input, customName: input.customName ?? null, isSystem: false },
      });
      res.status(201).json({ leaveType: toDetail(type) });
    }),
  );

  /** 修改假別。code 不在 schema 中；若請求夾帶 code 且與現值不同則明確拒絕。 */
  router.patch(
    '/:id',
    validate({ params: idParams, body: updateLeaveTypeSchema }),
    asyncHandler(async (req, res) => {
      const { id } = params<{ id: string }>(req);
      const input = body<UpdateLeaveTypeInput>(req);

      const existing = await prisma.leaveType.findUnique({ where: { id } });
      if (!existing) throw new AppError(ErrorCode.NOT_FOUND);

      const rawCode = (req.body as { code?: unknown })?.code;
      if (typeof rawCode === 'string' && rawCode !== existing.code) {
        throw new AppError(ErrorCode.LEAVE_TYPE_CODE_IMMUTABLE);
      }

      // 欄位皆為選填，「下限須為單位的倍數」只能在合併現值後判定
      const minimumUnitMinutes = input.minimumUnitMinutes ?? existing.minimumUnitMinutes;
      const minimumLeaveMinutes = input.minimumLeaveMinutes ?? existing.minimumLeaveMinutes;
      if (minimumLeaveMinutes % minimumUnitMinutes !== 0) {
        throw new AppError(ErrorCode.MINIMUM_LEAVE_NOT_MULTIPLE_OF_UNIT, {
          params: { minimumUnitMinutes, minimumLeaveMinutes },
        });
      }

      const type = await prisma.leaveType.update({ where: { id }, data: input });
      res.json({ leaveType: toDetail(type) });
    }),
  );

  router.delete(
    '/:id',
    validate({ params: idParams }),
    asyncHandler(async (req, res) => {
      const { id } = params<{ id: string }>(req);
      const existing = await prisma.leaveType.findUnique({ where: { id } });
      if (!existing) throw new AppError(ErrorCode.NOT_FOUND);

      // 內建假別與已被使用的假別都不可刪除，只能停用
      if (existing.isSystem || (await isInUse(prisma, id))) {
        throw new AppError(ErrorCode.LEAVE_TYPE_IN_USE);
      }

      await prisma.leaveType.delete({ where: { id } });
      res.status(204).end();
    }),
  );

  return router;
}
