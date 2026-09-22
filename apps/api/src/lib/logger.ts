import pino from 'pino';
import type { Env } from '../config/env';

/**
 * 應用程式記錄器。
 *
 * 開發環境輸出易讀格式，正式環境輸出結構化 JSON 供日誌系統收集。
 * redact 清單確保密碼、權杖與 cookie 絕不會出現在任何紀錄中。
 */
export function createLogger(env: Pick<Env, 'NODE_ENV'>) {
  const isProduction = env.NODE_ENV === 'production';

  return pino({
    level: env.NODE_ENV === 'test' ? 'silent' : isProduction ? 'info' : 'debug',
    // 任何路徑命中都會被遮蔽，避免機密隨請求或錯誤物件外流到日誌
    redact: {
      paths: [
        'req.headers.cookie',
        'req.headers.authorization',
        'res.headers["set-cookie"]',
        'req.body.password',
        'req.body.newPassword',
        'req.body.currentPassword',
        'req.body.token',
        '*.password',
        '*.passwordHash',
        '*.temporaryPassword',
        '*.token',
        '*.tokenHash',
      ],
      censor: '[REDACTED]',
    },
    ...(isProduction
      ? {}
      : {
          transport: {
            target: 'pino/file',
            options: { destination: 1 },
          },
        }),
  });
}

export type Logger = ReturnType<typeof createLogger>;
