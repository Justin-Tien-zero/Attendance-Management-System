import {
  ErrorCode,
  createDepartmentSchema,
  updateDepartmentSchema,
  type CreateDepartmentInput,
  type UpdateDepartmentInput,
} from '@ams/shared';
import type { PrismaClient } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import type { Env } from '../../config/env';
import { AppError } from '../../lib/app-error';
import { authenticate, requirePasswordChanged, requireRole } from '../../middleware/auth';
import { asyncHandler } from '../../middleware/error';
import { body, params, query, validate } from '../../middleware/validate';
import { assertDeletable, assertNoDepartmentCycle, getDepartmentTree } from './department.service';

export interface DepartmentRouterDeps {
  prisma: PrismaClient;
  env: Env;
}

const idParams = z.object({ id: z.string().uuid() });

export function createDepartmentRouter({ prisma, env }: DepartmentRouterDeps): Router {
  const router = Router();

  router.use(authenticate(env), requirePasswordChanged);

  // 部門樹為選擇部門時的基礎資料，所有已登入者皆可讀取
  router.get(
    '/',
    validate({ query: z.object({ includeInactive: z.coerce.boolean().default(false) }) }),
    asyncHandler(async (req, res) => {
      const { includeInactive } = query<{ includeInactive: boolean }>(req);
      res.json({ items: await getDepartmentTree(prisma, { includeInactive }) });
    }),
  );

  // 以下為管理者專屬
  router.use(requireRole('admin'));

  router.post(
    '/',
    validate({ body: createDepartmentSchema }),
    asyncHandler(async (req, res) => {
      const input = body<CreateDepartmentInput>(req);

      if (input.parentId) {
        const parent = await prisma.department.findUnique({ where: { id: input.parentId } });
        if (!parent) throw new AppError(ErrorCode.NOT_FOUND, { params: { field: 'parentId' } });
      }

      const department = await prisma.department.create({
        data: { name: input.name, parentId: input.parentId ?? null },
      });
      res.status(201).json({ department });
    }),
  );

  router.patch(
    '/:id',
    validate({ params: idParams, body: updateDepartmentSchema }),
    asyncHandler(async (req, res) => {
      const { id } = params<{ id: string }>(req);
      const input = body<UpdateDepartmentInput>(req);

      const existing = await prisma.department.findUnique({ where: { id } });
      if (!existing) throw new AppError(ErrorCode.NOT_FOUND);

      if (input.parentId !== undefined) {
        await assertNoDepartmentCycle(prisma, id, input.parentId ?? null);
      }

      const department = await prisma.department.update({
        where: { id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.parentId !== undefined ? { parentId: input.parentId } : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        },
      });
      res.json({ department });
    }),
  );

  /**
   * 刪除部門。
   *
   * 仍有在職成員或子部門時拒絕，並提示改用停用：刪除會讓歷史資料失去歸屬。
   */
  router.delete(
    '/:id',
    validate({ params: idParams }),
    asyncHandler(async (req, res) => {
      const { id } = params<{ id: string }>(req);

      const existing = await prisma.department.findUnique({ where: { id } });
      if (!existing) throw new AppError(ErrorCode.NOT_FOUND);

      await assertDeletable(prisma, id);
      await prisma.department.delete({ where: { id } });
      res.status(204).end();
    }),
  );

  return router;
}
