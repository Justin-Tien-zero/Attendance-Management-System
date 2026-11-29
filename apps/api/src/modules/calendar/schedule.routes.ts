import {
  ErrorCode,
  isBreakWithinShift,
  minutesToTime,
  timeToMinutes,
  updateWorkScheduleSchema,
  workScheduleSchema,
  type UpdateWorkScheduleInput,
  type WorkScheduleInput,
} from '@ams/shared';
import type { PrismaClient, WorkSchedule } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import type { Env } from '../../config/env';
import { AppError } from '../../lib/app-error';
import { authenticate, requirePasswordChanged, requireRole } from '../../middleware/auth';
import { asyncHandler } from '../../middleware/error';
import { body, params, validate } from '../../middleware/validate';
import { breakMinutesOf, dailyWorkMinutes } from './workday';

export interface ScheduleRouterDeps {
  prisma: PrismaClient;
  env: Env;
}

const idParams = z.object({ id: z.string().uuid() });

/** Prisma 的唯一鍵衝突錯誤代碼。 */
const UNIQUE_VIOLATION = 'P2002';

/**
 * 把班表代碼的唯一鍵衝突換成明確的錯誤代碼。
 *
 * 靠資料庫的唯一索引把關而非先查後寫，併發建立同一代碼時才不會兩筆都通過。
 */
async function withCodeConflict<T>(code: string | null | undefined, fn: () => Promise<T>) {
  try {
    return await fn();
  } catch (error) {
    if (
      typeof error === 'object' &&
      error !== null &&
      (error as { code?: string }).code === UNIQUE_VIOLATION &&
      String((error as { meta?: { target?: unknown } }).meta?.target ?? '').includes('code')
    ) {
      throw new AppError(ErrorCode.SCHEDULE_CODE_DUPLICATED, { params: { code: code ?? '' } });
    }
    throw error;
  }
}

async function toDetail(prisma: PrismaClient, schedule: WorkSchedule) {
  const assignedUserCount = await prisma.user.count({ where: { workScheduleId: schedule.id } });
  return {
    id: schedule.id,
    name: schedule.name,
    code: schedule.code,
    startTime: minutesToTime(schedule.startMinute),
    endTime: minutesToTime(schedule.endMinute),
    breakStartTime: minutesToTime(schedule.breakStartMinute),
    breakEndTime: minutesToTime(schedule.breakEndMinute),
    breakMinutes: breakMinutesOf(schedule),
    lateGraceMinutes: schedule.lateGraceMinutes,
    earlyLeaveGraceMinutes: schedule.earlyLeaveGraceMinutes,
    workdays: schedule.workdays,
    isDefault: schedule.isDefault,
    dailyWorkMinutes: dailyWorkMinutes(schedule),
    assignedUserCount,
  };
}

export function createScheduleRouter({ prisma, env }: ScheduleRouterDeps): Router {
  const router = Router();

  router.use(authenticate(env), requirePasswordChanged);

  // 班表為建立使用者時的選項來源，所有已登入者皆可讀取
  router.get(
    '/',
    asyncHandler(async (_req, res) => {
      const schedules = await prisma.workSchedule.findMany({ orderBy: { name: 'asc' } });
      res.json({ items: await Promise.all(schedules.map((s) => toDetail(prisma, s))) });
    }),
  );

  router.use(requireRole('admin'));

  router.post(
    '/',
    validate({ body: workScheduleSchema }),
    asyncHandler(async (req, res) => {
      const input = body<WorkScheduleInput>(req);

      const schedule = await withCodeConflict(input.code, () =>
        prisma.$transaction(async (tx) => {
          // 預設班表全系統唯一：設定新的預設之前先取消既有的
          if (input.isDefault) {
            await tx.workSchedule.updateMany({
              where: { isDefault: true },
              data: { isDefault: false },
            });
          }
          return tx.workSchedule.create({
            data: {
              name: input.name,
              code: input.code ?? null,
              startMinute: timeToMinutes(input.startTime),
              endMinute: timeToMinutes(input.endTime),
              breakStartMinute: timeToMinutes(input.breakStartTime),
              breakEndMinute: timeToMinutes(input.breakEndTime),
              lateGraceMinutes: input.lateGraceMinutes,
              earlyLeaveGraceMinutes: input.earlyLeaveGraceMinutes,
              workdays: input.workdays,
              isDefault: input.isDefault,
            },
          });
        }),
      );

      res.status(201).json({ schedule: await toDetail(prisma, schedule) });
    }),
  );

  router.patch(
    '/:id',
    validate({ params: idParams, body: updateWorkScheduleSchema }),
    asyncHandler(async (req, res) => {
      const { id } = params<{ id: string }>(req);
      const input = body<UpdateWorkScheduleInput>(req);

      const existing = await prisma.workSchedule.findUnique({ where: { id } });
      if (!existing) throw new AppError(ErrorCode.NOT_FOUND);

      // 取消預設會讓系統沒有預設班表，新使用者將無班表可套用
      if (input.isDefault === false && existing.isDefault) {
        throw new AppError(ErrorCode.DEFAULT_SCHEDULE_PROTECTED);
      }

      // 欄位皆為選填，休息時段是否落在班次內只能在合併現值後判定
      const merged = {
        startMinute:
          input.startTime !== undefined ? timeToMinutes(input.startTime) : existing.startMinute,
        endMinute: input.endTime !== undefined ? timeToMinutes(input.endTime) : existing.endMinute,
        breakStartMinute:
          input.breakStartTime !== undefined
            ? timeToMinutes(input.breakStartTime)
            : existing.breakStartMinute,
        breakEndMinute:
          input.breakEndTime !== undefined
            ? timeToMinutes(input.breakEndTime)
            : existing.breakEndMinute,
      };
      if (
        !isBreakWithinShift(
          merged.startMinute,
          merged.endMinute,
          merged.breakStartMinute,
          merged.breakEndMinute,
        )
      ) {
        throw new AppError(ErrorCode.BREAK_WINDOW_OUTSIDE_SHIFT);
      }

      const schedule = await withCodeConflict(input.code, () =>
        prisma.$transaction(async (tx) => {
          if (input.isDefault === true && !existing.isDefault) {
            await tx.workSchedule.updateMany({
              where: { isDefault: true },
              data: { isDefault: false },
            });
          }
          return tx.workSchedule.update({
            where: { id },
            data: {
              ...(input.name !== undefined ? { name: input.name } : {}),
              ...(input.code !== undefined ? { code: input.code } : {}),
              ...(input.startTime !== undefined
                ? { startMinute: timeToMinutes(input.startTime) }
                : {}),
              ...(input.endTime !== undefined ? { endMinute: timeToMinutes(input.endTime) } : {}),
              ...(input.breakStartTime !== undefined
                ? { breakStartMinute: timeToMinutes(input.breakStartTime) }
                : {}),
              ...(input.breakEndTime !== undefined
                ? { breakEndMinute: timeToMinutes(input.breakEndTime) }
                : {}),
              ...(input.lateGraceMinutes !== undefined
                ? { lateGraceMinutes: input.lateGraceMinutes }
                : {}),
              ...(input.earlyLeaveGraceMinutes !== undefined
                ? { earlyLeaveGraceMinutes: input.earlyLeaveGraceMinutes }
                : {}),
              ...(input.workdays !== undefined ? { workdays: input.workdays } : {}),
              ...(input.isDefault !== undefined ? { isDefault: input.isDefault } : {}),
            },
          });
        }),
      );

      res.json({ schedule: await toDetail(prisma, schedule) });
    }),
  );

  router.delete(
    '/:id',
    validate({ params: idParams }),
    asyncHandler(async (req, res) => {
      const { id } = params<{ id: string }>(req);

      const existing = await prisma.workSchedule.findUnique({ where: { id } });
      if (!existing) throw new AppError(ErrorCode.NOT_FOUND);
      if (existing.isDefault) throw new AppError(ErrorCode.DEFAULT_SCHEDULE_PROTECTED);

      // 被調班（不論過去或未來）或換班禁止組合引用的班表也不可刪除：
      // 過去的調班仍是出勤重算的依據，刪掉班表會讓那些日子無從判定
      const [assignedUserCount, assignmentCount, ruleCount] = await Promise.all([
        prisma.user.count({ where: { workScheduleId: id } }),
        prisma.dailyShiftAssignment.count({ where: { workScheduleId: id } }),
        prisma.shiftTransitionRule.count({
          where: { OR: [{ fromScheduleId: id }, { toScheduleId: id }] },
        }),
      ]);
      if (assignedUserCount + assignmentCount + ruleCount > 0) {
        throw new AppError(ErrorCode.SCHEDULE_IN_USE, {
          params: { assignedUserCount, assignmentCount, ruleCount },
        });
      }

      await prisma.workSchedule.delete({ where: { id } });
      res.status(204).end();
    }),
  );

  return router;
}
