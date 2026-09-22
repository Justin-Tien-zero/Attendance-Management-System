import type { PrismaClient } from '@prisma/client';
import cron from 'node-cron';
import type { Env } from '../../config/env';
import { toBusinessDate } from '../../lib/datetime';
import type { Logger } from '../../lib/logger';
import { grantStatutoryAnnualLeave, processExpiredBalances } from './grant.service';

/**
 * 額度維護作業：核給新年度特休、處理到期額度的遞延與失效。
 *
 * 兩層保護確保可重複執行：
 *   1. PostgreSQL 諮詢鎖防止多個 API 副本或手動觸發並行執行
 *   2. 核給本身以唯一索引保證同一週年度只核給一次
 */

/** 諮詢鎖的識別碼。任意固定整數，全系統只有此作業使用。 */
const ADVISORY_LOCK_KEY = 728_301;

export interface MaintenanceResult {
  ran: boolean;
  granted: number;
  deferred: number;
  forfeited: number;
  usersProcessed: number;
}

export async function runBalanceMaintenance(
  prisma: PrismaClient,
  asOf: string = toBusinessDate(new Date()),
): Promise<MaintenanceResult> {
  // 以獨立連線持有鎖：pg_try_advisory_lock 在同一 session 內可重入，
  // 用交易把整個作業包起來，鎖隨交易結束自動釋放
  return prisma.$transaction(
    async (tx) => {
      const [{ locked }]: { locked: boolean }[] = await tx.$queryRaw`
        SELECT pg_try_advisory_xact_lock(${ADVISORY_LOCK_KEY}) AS locked
      `;
      if (!locked) {
        return { ran: false, granted: 0, deferred: 0, forfeited: 0, usersProcessed: 0 };
      }

      const users = await tx.user.findMany({ where: { status: 'active' }, select: { id: true } });
      let granted = 0;
      for (const user of users) {
        granted += await grantStatutoryAnnualLeave(tx, user.id, asOf);
      }

      const expiry = await processExpiredBalances(tx, asOf);
      return { ran: true, granted, ...expiry, usersProcessed: users.length };
    },
    { timeout: 120_000 },
  );
}

/** 依環境變數的 cron 排程啟動作業。回傳停止函式。 */
export function scheduleBalanceMaintenance(
  prisma: PrismaClient,
  env: Env,
  logger: Logger,
): () => void {
  if (!env.SCHEDULER_ENABLED) {
    logger.info('排程器已停用，額度維護作業不會自動執行');
    return () => {};
  }

  const task = cron.schedule(
    env.BALANCE_MAINTENANCE_CRON,
    async () => {
      try {
        const result = await runBalanceMaintenance(prisma);
        logger.info(result, '額度維護作業完成');
      } catch (error) {
        logger.error({ err: error }, '額度維護作業失敗');
      }
    },
    { timezone: env.APP_TIMEZONE },
  );

  logger.info({ cron: env.BALANCE_MAINTENANCE_CRON }, '額度維護作業已排程');
  return () => {
    task.stop();
  };
}
