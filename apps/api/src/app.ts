import type { PrismaClient } from '@prisma/client';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { join, resolve } from 'node:path';
import pinoHttp from 'pino-http';
import type { Env } from './config/env';
import { createLogger, type Logger } from './lib/logger';
import { getPrisma } from './lib/prisma';
import type { HandbookPorts } from './modules/handbook/create-ports';
import type { MailPort } from './modules/mail/mail-port';
import { errorHandler, notFoundHandler } from './middleware/error';
import { createApiRouter } from './routes';

export interface AppDeps {
  env: Env;
  logger?: Logger;
  prisma?: PrismaClient;
  mailer: MailPort;
  /** 手冊問答的外部服務。未提供時依環境變數建立 */
  handbookPorts?: HandbookPorts | null;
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
  handbookPorts,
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

  app.use('/api', createApiRouter({ env, logger, prisma, mailer, handbookPorts }));

  // 單一服務模式：同一個 Express 也供應前端。必須掛在 /api 之後，
  // 否則不存在的 API 端點會回傳 index.html，破壞 { error: { code } } 的錯誤契約
  if (env.WEB_DIST_DIR) mountWebClient(app, env.WEB_DIST_DIR);

  // 錯誤處理必須掛在所有路由之後
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

/**
 * 供應前端的靜態產物與單頁應用的路由。
 *
 * 快取策略沿用原本 nginx 的那一份，不另立一套：帶內容雜湊的資產長期快取，
 * index.html 一律不快取——否則部署後使用者拿到的仍是舊的進入點，
 * 而它引用的雜湊檔名已經不存在，畫面會整片空白。
 */
function mountWebClient(app: Express, distDir: string): void {
  const dist = resolve(distDir);
  const indexHtml = join(dist, 'index.html');

  app.use(
    express.static(dist, {
      // index.html 一律走下面的 fallback，才能統一套上不快取的標頭
      index: false,
      setHeaders: (res, filePath) => {
        res.setHeader(
          'Cache-Control',
          filePath.endsWith('.html')
            ? 'no-store, must-revalidate'
            : 'public, max-age=31536000, immutable',
        );
      },
    }),
  );

  // 單頁應用的路由交由前端處理：找不到實體檔案的 GET 一律回傳 index.html
  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    if (req.path === '/api' || req.path.startsWith('/api/')) return next();
    res.setHeader('Cache-Control', 'no-store, must-revalidate');
    res.sendFile(indexHtml, (err) => {
      if (err) next(err);
    });
  });
}
