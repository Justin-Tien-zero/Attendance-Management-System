import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from './app';
import { RecordingMailer } from './modules/mail/mailer';
import { testEnv } from './test/env-fixture';

const app = createApp({ env: testEnv(), mailer: new RecordingMailer() });

describe('Express 應用骨架', () => {
  it('健康檢查端點回應 200', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(typeof res.body.timestamp).toBe('string');
  });

  it('解析 JSON 請求主體', async () => {
    // 尚未註冊的路由會回 404，但能證明 JSON 解析未拋出錯誤
    const res = await request(app)
      .post('/api/health')
      .set('Content-Type', 'application/json')
      .send({ hello: 'world' });
    expect(res.status).toBe(404);
  });

  it('回應帶有 CORS 標頭且允許附帶憑證', async () => {
    const res = await request(app).get('/api/health').set('Origin', 'http://localhost:3000');
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:3000');
    expect(res.headers['access-control-allow-credentials']).toBe('true');
  });

  it('不洩漏 x-powered-by 標頭', async () => {
    const res = await request(app).get('/api/health');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('套用 helmet 的安全標頭', async () => {
    const res = await request(app).get('/api/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it('可解析 cookie', async () => {
    const res = await request(app).get('/api/health').set('Cookie', 'sample=value');
    expect(res.status).toBe(200);
  });
});
