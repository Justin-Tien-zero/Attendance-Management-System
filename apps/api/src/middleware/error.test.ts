import { ErrorCode } from '@ams/shared';
import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { AppError } from '../lib/app-error';
import { asyncHandler, errorHandler, notFoundHandler } from './error';

/** 建立一個只掛載測試路由與錯誤處理的最小應用。 */
function buildApp() {
  const app = express();
  app.use(express.json());

  app.get('/app-error', () => {
    throw new AppError(ErrorCode.INSUFFICIENT_BALANCE, {
      params: { availableMinutes: 480, requestedMinutes: 960 },
    });
  });

  app.get('/forbidden', () => {
    throw new AppError(ErrorCode.FORBIDDEN);
  });

  app.get('/unauthenticated', () => {
    throw new AppError(ErrorCode.UNAUTHENTICATED);
  });

  app.get('/conflict', () => {
    throw new AppError(ErrorCode.EMAIL_ALREADY_EXISTS);
  });

  app.get('/unexpected', () => {
    throw new Error('資料庫連線中斷：這段文字絕不可出現在回應中');
  });

  app.get(
    '/async-error',
    asyncHandler(async () => {
      await Promise.resolve();
      throw new AppError(ErrorCode.NOT_FOUND);
    }),
  );

  app.post('/echo', (req, res) => res.json(req.body));

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

const app = buildApp();

/** 偵測回應中是否出現中文或看起來像敘述句的英文。 */
function containsHumanText(value: unknown): boolean {
  const json = JSON.stringify(value);
  // 任何中日韓統一表意文字
  if (/[\u4e00-\u9fff]/.test(json)) return true;
  // 含空格的英文詞組（代碼一律為 snake_case，不含空格）
  if (/"[^"]*[A-Za-z]+ +[A-Za-z]+[^"]*"/.test(json)) return true;
  return false;
}

describe('統一錯誤處理', () => {
  it('業務錯誤轉為對應的錯誤代碼與參數', async () => {
    const res = await request(app).get('/app-error');
    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      error: {
        code: ErrorCode.INSUFFICIENT_BALANCE,
        params: { availableMinutes: 480, requestedMinutes: 960 },
      },
    });
  });

  it('未認證與權限不足使用不同代碼與狀態碼', async () => {
    const unauth = await request(app).get('/unauthenticated');
    const forbidden = await request(app).get('/forbidden');
    expect(unauth.status).toBe(401);
    expect(unauth.body.error.code).toBe(ErrorCode.UNAUTHENTICATED);
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error.code).toBe(ErrorCode.FORBIDDEN);
    expect(unauth.body.error.code).not.toBe(forbidden.body.error.code);
  });

  it('衝突類錯誤回應 409', async () => {
    const res = await request(app).get('/conflict');
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe(ErrorCode.EMAIL_ALREADY_EXISTS);
  });

  it('未預期的錯誤轉為通用代碼，且不洩漏原始訊息', async () => {
    const res = await request(app).get('/unexpected');
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: { code: ErrorCode.INTERNAL_ERROR } });
    expect(JSON.stringify(res.body)).not.toContain('資料庫連線中斷');
    expect(res.body.error.stack).toBeUndefined();
  });

  it('非同步處理函式拋出的錯誤也會被接住', async () => {
    const res = await request(app).get('/async-error');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe(ErrorCode.NOT_FOUND);
  });

  it('未匹配的路由回傳 NOT_FOUND 代碼而非 HTML', async () => {
    const res = await request(app).get('/no-such-route');
    expect(res.status).toBe(404);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect(res.body.error.code).toBe(ErrorCode.NOT_FOUND);
  });

  it('格式不正確的 JSON 視為驗證失敗而非伺服器錯誤', async () => {
    const res = await request(app)
      .post('/echo')
      .set('Content-Type', 'application/json')
      .send('{"broken":');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ErrorCode.VALIDATION_FAILED);
  });

  it('所有錯誤回應皆不含中文或英文敘述句', async () => {
    const paths = [
      '/app-error',
      '/forbidden',
      '/unauthenticated',
      '/conflict',
      '/unexpected',
      '/async-error',
      '/no-such-route',
    ];
    for (const path of paths) {
      const res = await request(app).get(path);
      expect(containsHumanText(res.body), `${path} 的回應含有顯示文字`).toBe(false);
    }
  });
});
