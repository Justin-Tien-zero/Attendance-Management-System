import type { PrismaClient } from '@prisma/client';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import pinoHttp from 'pino-http';
import type { Env } from './config/env';
import { createLogger, type Logger } from './lib/logger';
import { getPrisma } from './lib/prisma';
import type { MailPort } from './modules/mail/mail-port';
import { errorHandler, notFoundHandler } from './middleware/error';
import { createApiRouter } from './routes';

export interface AppDeps {
  env: Env;
  logger?: Logger;
  prisma?: PrismaClient;
  mailer: MailPort;
}

/**
 * 組裝 Express 應用。
 *
 * 與 server.ts 分離是為了讓整合測試能直接取得 app 實例，不需真的監聽連接埠，
 * 也能注入測試用的資料庫連線與假的寄信管道。
 */
export function createApp({
  env,
  logger = createLogger(env),
  prisma = getPrisma(),
  mailer,
}: AppDeps): Express {
  const app = express();

  // 反向代理（nginx、容器網路）之後才能取得真實來源 IP，打卡需要記錄它
  app.set('trust proxy', true);
  app.disable('x-powered-by');

  app.use(
    pinoHttp({
      logger,
      // 健康檢查每 10 秒一次，不值得記錄
      autoLogging: { ignore: (req) => req.url === '/api/health' },
    }),
  );

  app.use(
    helmet({
      // API 不提供 HTML，關閉 CSP 以免干擾前端的跨來源請求
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );

  app.use(
    cors({
      origin: env.APP_BASE_URL,
      // 認證憑證以 httpOnly cookie 傳遞，必須允許附帶憑證
      credentials: true,
    }),
  );

  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));
  app.use(cookieParser());

  app.use('/api', createApiRouter({ env, logger, prisma, mailer }));

  // 錯誤處理必須掛在所有路由之後
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
