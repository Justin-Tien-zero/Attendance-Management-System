import {
  assignShiftsSchema,
  createShiftTransitionRuleSchema,
  ErrorCode,
  Role,
  setShiftEditorDepartmentsSchema,
  shiftRosterQuerySchema,
  type AssignShiftsInput,
  type CreateShiftTransitionRuleInput,
  type SetShiftEditorDepartmentsInput,
  type ShiftEditableDepartment,
  type ShiftEditorDepartmentsResponse,
  type ShiftRosterQuery,
  type ShiftTransitionRuleDetail,
} from '@ams/shared';
import type { PrismaClient } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import type { Env } from '../../config/env';
import { AppError } from '../../lib/app-error';
import { authenticate, requirePasswordChanged, requireRole } from '../../middleware/auth';
import { asyncHandler } from '../../middleware/error';
import { body, params, query, validate } from '../../middleware/validate';
import { getEditableDepartmentIds } from './permission';
import { assignShifts, buildRoster } from './shift.service';

export interface ShiftRouterDeps {
  prisma: PrismaClient;
  env: Env;
}

const idParams = z.object({ id: z.string().uuid() });
const userIdParams = z.object({ userId: z.string().uuid() });

/** Prisma 的唯一鍵衝突錯誤代碼。 */
const UNIQUE_VIOLATION = 'P2002';

type RuleRow = {
  id: string;
  fromScheduleId: string;
  toScheduleId: string;
  createdAt: Date;
  fromSchedule: { code: string | null; name: string };
  toSchedule: { code: string | null; name: string };
};

function toRuleDetail(r: RuleRow): ShiftTransitionRuleDetail {
  return {
    id: r.id,
    fromScheduleId: r.fromScheduleId,
    fromCode: r.fromSchedule.code,
    fromName: r.fromSchedule.name,
    toScheduleId: r.toScheduleId,
    toCode: r.toSchedule.code,
    toName: r.toSchedule.name,
    createdAt: r.createdAt.toISOString(),
  };
}

const ruleInclude = {
  fromSchedule: { select: { code: true, name: true } },
  toSchedule: { select: { code: true, name: true } },
} as const;

export function createShiftRouter({ prisma, env }: ShiftRouterDeps): Router {
  const router = Router();

  router.use(authenticate(env), requirePasswordChanged);

  /** 目前使用者可排班的部門，供排班表的部門選單使用。管理者為所有啟用中的部門。 */
  router.get(
    '/editable-departments',
    asyncHandler(async (req, res) => {
      const actor = req.auth!;
      const where =
        actor.role === Role.ADMIN
          ? { isActive: true }
          : { id: { in: [...(await getEditableDepartmentIds(prisma, actor.userId))] } };
      const departments = await prisma.department.findMany({
        where,
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      });
      const items: ShiftEditableDepartment[] = departments;
      res.json({ items });
    }),
  );

  router.get(
    '/roster',
    validate({ query: shiftRosterQuerySchema }),
    asyncHandler(async (req, res) => {
      res.json(await buildRoster(prisma, req.auth!, query<ShiftRosterQuery>(req)));
    }),
  );

  router.put(
    '/assignments',
    validate({ body: assignShiftsSchema }),
    asyncHandler(async (req, res) => {
      res.json(await assignShifts(prisma, req.auth!, body<AssignShiftsInput>(req)));
    }),
  );

  // --- 以下為管理者維護 ---------------------------------------------------

  router.get(
    '/editor-departments/:userId',
    requireRole(Role.ADMIN),
    validate({ params: userIdParams }),
    asyncHandler(async (req, res) => {
      const { userId } = params<{ userId: string }>(req);
      const rows = await prisma.shiftEditorDepartment.findMany({
        where: { userId },
        select: { departmentId: true },
      });
      const response: ShiftEditorDepartmentsResponse = {
        departmentIds: rows.map((r) => r.departmentId),
      };
      res.json(response);
    }),
  );

  /** 整組取代某使用者的調班授權部門。空陣列即移除調班權限。 */
  router.put(
    '/editor-departments/:userId',
    requireRole(Role.ADMIN),
    validate({ params: userIdParams, body: setShiftEditorDepartmentsSchema }),
    asyncHandler(async (req, res) => {
      const { userId } = params<{ userId: string }>(req);
      const { departmentIds } = body<SetShiftEditorDepartmentsInput>(req);

      const [user, departmentCount] = await Promise.all([
        prisma.user.findUnique({ where: { id: userId }, select: { id: true } }),
        prisma.department.count({ where: { id: { in: departmentIds } } }),
      ]);
      if (!user) throw new AppError(ErrorCode.NOT_FOUND, { params: { resource: 'user' } });
      if (departmentCount !== departmentIds.length) {
        throw new AppError(ErrorCode.NOT_FOUND, { params: { resource: 'department' } });
      }

      await prisma.$transaction([
        prisma.shiftEditorDepartment.deleteMany({ where: { userId } }),
        prisma.shiftEditorDepartment.createMany({
          data: departmentIds.map((departmentId) => ({
            userId,
            departmentId,
            grantedById: req.auth!.userId,
          })),
        }),
      ]);

      const response: ShiftEditorDepartmentsResponse = { departmentIds };
      res.json(response);
    }),
  );

  router.get(
    '/transition-rules',
    requireRole(Role.ADMIN),
    asyncHandler(async (_req, res) => {
      const rules = await prisma.shiftTransitionRule.findMany({
        include: ruleInclude,
        orderBy: { createdAt: 'asc' },
      });
      res.json({ items: rules.map(toRuleDetail) });
    }),
  );

  router.post(
    '/transition-rules',
    requireRole(Role.ADMIN),
    validate({ body: createShiftTransitionRuleSchema }),
    asyncHandler(async (req, res) => {
      const input = body<CreateShiftTransitionRuleInput>(req);
      const found = await prisma.workSchedule.count({
        where: { id: { in: [input.fromScheduleId, input.toScheduleId] } },
      });
      const expected = input.fromScheduleId === input.toScheduleId ? 1 : 2;
      if (found !== expected) {
        throw new AppError(ErrorCode.NOT_FOUND, { params: { resource: 'work_schedule' } });
      }

      try {
        const rule = await prisma.shiftTransitionRule.create({
          data: input,
          include: ruleInclude,
        });
        res.status(201).json({ rule: toRuleDetail(rule) });
      } catch (error) {
        if ((error as { code?: string }).code === UNIQUE_VIOLATION) {
          throw new AppError(ErrorCode.SHIFT_TRANSITION_RULE_DUPLICATE);
        }
        throw error;
      }
    }),
  );

  router.delete(
    '/transition-rules/:id',
    requireRole(Role.ADMIN),
    validate({ params: idParams }),
    asyncHandler(async (req, res) => {
      const { id } = params<{ id: string }>(req);
      const deleted = await prisma.shiftTransitionRule.deleteMany({ where: { id } });
      if (deleted.count === 0) throw new AppError(ErrorCode.NOT_FOUND);
      res.status(204).end();
    }),
  );

  return router;
}
