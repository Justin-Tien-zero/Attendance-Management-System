import {
  adjustBalanceSchema,
  listBalanceTransactionsQuerySchema,
  type AdjustBalanceInput,
  type BalanceTransactionDetail,
  type LeaveBalanceDetail,
} from '@ams/shared';
import type { Prisma, PrismaClient } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import type { Env } from '../../config/env';
import { businessDateToString } from '../../lib/datetime';
import {
  authenticate,
  requireAuth,
  requirePasswordChanged,
  requireRole,
} from '../../middleware/auth';
import { asyncHandler } from '../../middleware/error';
import { body, params, query, validate } from '../../middleware/validate';
import { assertCanAccessUser } from '../users/visibility.service';
import { availableMinutes, getBalanceSummary } from './balance.service';
import { adjustBalance } from './grant.service';
import { runBalanceMaintenance } from './maintenance.job';

export interface BalanceRouterDeps {
  prisma: PrismaClient;
  env: Env;
}

export function createBalanceRouter({ prisma, env }: BalanceRouterDeps): Router {
  const router = Router();

  router.use(authenticate(env), requirePasswordChanged);

  /** 自己或可視範圍內某人的額度摘要與明細。 */
  router.get(
    '/users/:userId',
    validate({ params: z.object({ userId: z.string().uuid() }) }),
    asyncHandler(async (req, res) => {
      const actor = requireAuth(req);
      const { userId } = params<{ userId: string }>(req);
      await assertCanAccessUser(prisma, actor, userId);

      const [summary, balances] = await Promise.all([
        getBalanceSummary(prisma, userId),
        prisma.leaveBalance.findMany({
          where: { userId },
          include: { leaveType: { select: { code: true } } },
          orderBy: [{ leaveTypeId: 'asc' }, { expiresAt: 'asc' }],
        }),
      ]);

      const details: LeaveBalanceDetail[] = balances.map((b) => ({
        id: b.id,
        leaveTypeId: b.leaveTypeId,
        leaveTypeCode: b.leaveType.code,
        periodStart: businessDateToString(b.periodStart),
        periodEnd: businessDateToString(b.periodEnd),
        expiresAt: businessDateToString(b.expiresAt),
        grantedMinutes: b.grantedMinutes,
        usedMinutes: b.usedMinutes,
        availableMinutes: availableMinutes(b),
        source: b.source as LeaveBalanceDetail['source'],
        isDeferred: b.isDeferred,
        isForfeited: b.isForfeited,
        forfeitedMinutes: b.forfeitedMinutes,
      }));

      res.json({ summary, balances: details });
    }),
  );

  router.get(
    '/me',
    asyncHandler(async (req, res) => {
      const { userId } = requireAuth(req);
      res.json({ summary: await getBalanceSummary(prisma, userId) });
    }),
  );

  /** 額度異動歷程。依時間排序並顯示關聯單據與操作者。 */
  router.get(
    '/transactions',
    validate({ query: listBalanceTransactionsQuerySchema }),
    asyncHandler(async (req, res) => {
      const actor = requireAuth(req);
      const q = query<{ page: number; pageSize: number; userId?: string; leaveTypeId?: string }>(
        req,
      );
      const userId = q.userId ?? actor.userId;
      await assertCanAccessUser(prisma, actor, userId);

      const where: Prisma.LeaveBalanceTransactionWhereInput = {
        userId,
        ...(q.leaveTypeId ? { leaveTypeId: q.leaveTypeId } : {}),
      };
      const [rows, total] = await Promise.all([
        prisma.leaveBalanceTransaction.findMany({
          where,
          include: { leaveType: { select: { code: true } } },
          orderBy: { occurredAt: 'desc' },
          skip: (q.page - 1) * q.pageSize,
          take: q.pageSize,
        }),
        prisma.leaveBalanceTransaction.count({ where }),
      ]);

      const operatorIds = [...new Set(rows.map((r) => r.operatorId).filter(Boolean))] as string[];
      const operators = operatorIds.length
        ? await prisma.user.findMany({
            where: { id: { in: operatorIds } },
            select: { id: true, name: true },
          })
        : [];
      const nameOf = new Map(operators.map((o) => [o.id, o.name]));

      const items: BalanceTransactionDetail[] = rows.map((r) => ({
        id: r.id,
        balanceId: r.balanceId,
        leaveTypeCode: r.leaveType.code,
        type: r.type as BalanceTransactionDetail['type'],
        deltaMinutes: r.deltaMinutes,
        occurredAt: r.occurredAt.toISOString(),
        reason: r.reason,
        operatorId: r.operatorId,
        operatorName: r.operatorId ? (nameOf.get(r.operatorId) ?? null) : null,
        relatedRequestType: r.relatedRequestType,
        relatedRequestId: r.relatedRequestId,
      }));

      res.json({ items, page: q.page, pageSize: q.pageSize, total });
    }),
  );

  router.use(requireRole('admin'));

  router.post(
    '/adjust',
    validate({ body: adjustBalanceSchema }),
    asyncHandler(async (req, res) => {
      const actor = requireAuth(req);
      const input = body<AdjustBalanceInput>(req);
      await adjustBalance(prisma, actor.userId, {
        userId: input.userId,
        leaveTypeId: input.leaveTypeId,
        deltaMinutes: input.deltaMinutes,
        reason: input.reason,
        ...(input.expiresAt ? { expiresAt: input.expiresAt } : {}),
      });
      res.json({ summary: await getBalanceSummary(prisma, input.userId) });
    }),
  );

  /** 手動觸發額度維護作業。 */
  router.post(
    '/maintenance/run',
    asyncHandler(async (_req, res) => {
      res.json(await runBalanceMaintenance(prisma));
    }),
  );

  return router;
}
