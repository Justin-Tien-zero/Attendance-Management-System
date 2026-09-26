import {
  ErrorCode,
  dailyAttendanceQuerySchema,
  dashboardRangeQuerySchema,
  workforceQuerySchema,
  type DailyAttendanceQuery,
  type DashboardRangeQuery,
  type WorkforceQuery,
} from '@ams/shared';
import type { PrismaClient } from '@prisma/client';
import { Router } from 'express';
import type { Env } from '../../config/env';
import { AppError } from '../../lib/app-error';
import { authenticate, requireAuth, requirePasswordChanged } from '../../middleware/auth';
import { asyncHandler } from '../../middleware/error';
import { query, validate } from '../../middleware/validate';
import {
  buildAttendance,
  buildDailyAttendance,
  buildWorkforce,
  canViewDashboard,
  loadDashboardData,
  resolvePeriod,
} from './dashboard.service';

export interface DashboardRouterDeps {
  prisma: PrismaClient;
  env: Env;
}

/**
 * 人力與出勤儀表板。
 *
 * 拆成三個端點而非一個大端點：下鑽明細只在使用者點擊後才需要，合併會讓
 * 首次載入白白算一次逐日矩陣；人力與出勤分開則讓兩區塊能獨立重載。
 */
export function createDashboardRouter({ prisma, env }: DashboardRouterDeps): Router {
  const router = Router();

  router.use(authenticate(env), requirePasswordChanged);

  /**
   * 可視範圍守衛。
   *
   * 管理者看全公司、主管看自己的管理鏈；既非管理者也無下屬者一律拒絕，
   * 否則這一頁會變成每個人都看得到自己一個人的統計。
   */
  router.use(
    asyncHandler(async (req, _res, next) => {
      const actor = requireAuth(req);
      if (!(await canViewDashboard(prisma, actor))) throw new AppError(ErrorCode.FORBIDDEN);
      next();
    }),
  );

  router.get(
    '/workforce',
    validate({ query: workforceQuerySchema }),
    asyncHandler(async (req, res) => {
      const actor = requireAuth(req);
      const { from, to, interval } = query<WorkforceQuery>(req);

      const period = resolvePeriod(from, to);
      const data = await loadDashboardData(prisma, actor, period);

      res.json({ period, ...buildWorkforce(data, period, interval) });
    }),
  );

  router.get(
    '/attendance',
    validate({ query: dashboardRangeQuerySchema }),
    asyncHandler(async (req, res) => {
      const actor = requireAuth(req);
      const { from, to } = query<DashboardRangeQuery>(req);

      const period = resolvePeriod(from, to);
      const data = await loadDashboardData(prisma, actor, period);

      res.json({ period, ...buildAttendance(data, period) });
    }),
  );

  router.get(
    '/attendance/daily',
    validate({ query: dailyAttendanceQuerySchema }),
    asyncHandler(async (req, res) => {
      const actor = requireAuth(req);
      const { from, to, dimension, departmentId, scheduleCode } = query<DailyAttendanceQuery>(req);

      const period = resolvePeriod(from, to);
      const data = await loadDashboardData(prisma, actor, period);
      // 維度決定該讀哪一個篩選參數，另一個即使帶了也不生效
      const groupKey = (dimension === 'department' ? departmentId : scheduleCode) ?? null;

      res.json({ period, ...buildDailyAttendance(data, period, dimension, groupKey) });
    }),
  );

  return router;
}
