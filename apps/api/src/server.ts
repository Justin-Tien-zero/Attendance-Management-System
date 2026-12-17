import { createApp } from './app';
import { EnvValidationError, loadEnv, type Env } from './config/env';
import { createLogger } from './lib/logger';
import { getPrisma } from './lib/prisma';
import { scheduleBalanceMaintenance } from './modules/balance/maintenance.job';
import { scheduleMobilityNotify } from './modules/mobility/notify.job';
import { createMailer } from './modules/mail/create-mailer';

/**
 * API 進入點。
 *
 * 啟動的第一件事是驗證環境變數：任一必要變數缺漏或格式不合法時立即以非零狀態
 * 結束，並列出出問題的變數名稱，絕不以預設值靜默啟動。
 */
function loadEnvOrExit(): Env {
  try {
    return loadEnv();
  } catch (error) {
    if (error instanceof EnvValidationError) {
      console.error(error.message);
      process.exit(1);
    }
    throw error;
  }
}

function bootstrap(): void {
  const env = loadEnvOrExit();
  const logger = createLogger(env);
  const prisma = getPrisma();
  const mailer = createMailer({ prisma, env, logger });
  const app = createApp({ env, logger, prisma, mailer });

  const stopMaintenance = scheduleBalanceMaintenance(prisma, env, logger);
  const stopMobilityNotify = scheduleMobilityNotify(prisma, env, mailer, logger);

  const server = app.listen(env.API_PORT, () => {
    logger.info({ port: env.API_PORT, env: env.NODE_ENV }, 'API 已啟動');
  });

  const shutdown = (signal: string) => {
    logger.info({ signal }, '收到終止訊號，正在關閉伺服器');
    stopMaintenance();
    stopMobilityNotify();
    server.close(() => process.exit(0));
    // 逾時仍未關閉則強制結束，避免容器停止流程卡住
    setTimeout(() => process.exit(1), 10_000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

bootstrap();
