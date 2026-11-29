import {
  ErrorCode,
  holidaySchema,
  importHolidaysSchema,
  type HolidayInput,
  type ImportHolidaysInput,
  type ImportHolidaysResult,
} from '@ams/shared';
import { Prisma, type PrismaClient } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import type { Env } from '../../config/env';
import { AppError } from '../../lib/app-error';
import { businessDateToString, fromBusinessDate } from '../../lib/datetime';
import { authenticate, requirePasswordChanged, requireRole } from '../../middleware/auth';
import { asyncHandler } from '../../middleware/error';
import { body, params, query, validate } from '../../middleware/validate';
import { getWorkingDays } from './calendar.service';

export interface HolidayRouterDeps {
  prisma: PrismaClient;
  env: Env;
}

const idParams = z.object({ id: z.string().uuid() });

/** Prisma 的唯一鍵衝突錯誤代碼。 */
const UNIQUE_VIOLATION = 'P2002';

export function createHolidayRouter({ prisma, env }: HolidayRouterDeps): Router {
  const router = Router();

  router.use(authenticate(env), requirePasswordChanged);

  // 行事曆是選擇請假日期時的基礎資料，所有已登入者皆可讀取
  router.get(
    '/',
    validate({
      query: z.object({
        from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      }),
    }),
    asyncHandler(async (req, res) => {
      const { from, to } = query<{ from: string; to: string }>(req);
      const holidays = await prisma.holiday.findMany({
        where: {
          date: { gte: fromBusinessDate(from), lte: fromBusinessDate(to) },
        },
        orderBy: { date: 'asc' },
      });

      res.json({
        items: holidays.map((h) => ({
          id: h.id,
          date: businessDateToString(h.date),
          name: h.name,
          type: h.type,
        })),
      });
    }),
  );

  /**
   * 查詢區間內每一日的工作日判定與適用班別（含調班），
   * 供「我的班表」月曆、首頁的今日班次與請假試算使用。
   */
  router.get(
    '/working-days',
    validate({
      query: z.object({
        from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        userId: z.string().uuid().optional(),
      }),
    }),
    asyncHandler(async (req, res) => {
      const { from, to, userId } = query<{ from: string; to: string; userId?: string }>(req);
      const targetUserId = userId ?? req.auth!.userId;

      // 他人的班表需經可視範圍檢查；擁有對方部門調班權限者也可檢視（僅限班表）
      if (targetUserId !== req.auth!.userId) {
        const { canViewShiftsOf } = await import('../users/visibility.service');
        if (!(await canViewShiftsOf(prisma, req.auth!, targetUserId))) {
          throw new AppError(ErrorCode.FORBIDDEN);
        }
      }

      res.json({ items: await getWorkingDays(prisma, targetUserId, from, to) });
    }),
  );

  router.use(requireRole('admin'));

  router.post(
    '/',
    validate({ body: holidaySchema }),
    asyncHandler(async (req, res) => {
      const input = body<HolidayInput>(req);

      try {
        const holiday = await prisma.holiday.create({
          data: { date: fromBusinessDate(input.date), name: input.name, type: input.type },
        });
        res.status(201).json({
          holiday: { ...holiday, date: businessDateToString(holiday.date) },
        });
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === UNIQUE_VIOLATION
        ) {
          throw new AppError(ErrorCode.HOLIDAY_DATE_DUPLICATE, { params: { date: input.date } });
        }
        throw error;
      }
    }),
  );

  /**
   * 年度批次匯入。
   *
   * 逐筆建立並略過已存在的日期，不因單筆重複而中斷整批匯入 ——
   * 匯入年度假日時，部分日期已存在是常態。
   */
  router.post(
    '/import',
    validate({ body: importHolidaysSchema }),
    asyncHandler(async (req, res) => {
      const { items } = body<ImportHolidaysInput>(req);

      const result: ImportHolidaysResult = { created: 0, skipped: 0, skippedDates: [] };

      for (const item of items) {
        try {
          await prisma.holiday.create({
            data: { date: fromBusinessDate(item.date), name: item.name, type: item.type },
          });
          result.created += 1;
        } catch (error) {
          if (
            error instanceof Prisma.PrismaClientKnownRequestError &&
            error.code === UNIQUE_VIOLATION
          ) {
            result.skipped += 1;
            result.skippedDates.push(item.date);
            continue;
          }
          throw error;
        }
      }

      res.json(result);
    }),
  );

  router.patch(
    '/:id',
    validate({ params: idParams, body: holidaySchema.partial() }),
    asyncHandler(async (req, res) => {
      const { id } = params<{ id: string }>(req);
      const input = body<Partial<HolidayInput>>(req);

      const existing = await prisma.holiday.findUnique({ where: { id } });
      if (!existing) throw new AppError(ErrorCode.NOT_FOUND);

      try {
        const holiday = await prisma.holiday.update({
          where: { id },
          data: {
            ...(input.date !== undefined ? { date: fromBusinessDate(input.date) } : {}),
            ...(input.name !== undefined ? { name: input.name } : {}),
            ...(input.type !== undefined ? { type: input.type } : {}),
          },
        });
        res.json({ holiday: { ...holiday, date: businessDateToString(holiday.date) } });
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === UNIQUE_VIOLATION
        ) {
          throw new AppError(ErrorCode.HOLIDAY_DATE_DUPLICATE);
        }
        throw error;
      }
    }),
  );

  router.delete(
    '/:id',
    validate({ params: idParams }),
    asyncHandler(async (req, res) => {
      const { id } = params<{ id: string }>(req);
      const existing = await prisma.holiday.findUnique({ where: { id } });
      if (!existing) throw new AppError(ErrorCode.NOT_FOUND);

      await prisma.holiday.delete({ where: { id } });
      res.status(204).end();
    }),
  );

  return router;
}
