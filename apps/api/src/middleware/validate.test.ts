import { ErrorCode, createUserSchema, idSchema, listUsersQuerySchema } from '@ams/shared';
import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { errorHandler, notFoundHandler } from './error';
import { body, params, query, validate } from './validate';

function buildApp() {
  const app = express();
  app.use(express.json());

  app.post('/users', validate({ body: createUserSchema }), (req, res) => {
    res.json(body(req));
  });

  app.get('/users', validate({ query: listUsersQuerySchema }), (req, res) => {
    res.json(query(req));
  });

  app.get('/users/:id', validate({ params: z.object({ id: idSchema }) }), (req, res) => {
    res.json(params(req));
  });

  app.post('/strict', validate({ body: z.object({ name: z.string() }).strict() }), (req, res) =>
    res.json(body(req)),
  );

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

const app = buildApp();

describe('請求驗證 middleware', () => {
  it('合法請求通過並回傳解析後的值', async () => {
    const res = await request(app).post('/users').send({
      email: 'New@Example.com',
      name: '王小明',
      employeeNo: 'E001',
      hireDate: '2024-03-01',
    });
    expect(res.status).toBe(200);
    // 解析後的值套用了 schema 的轉換與預設值
    expect(res.body.email).toBe('new@example.com');
    expect(res.body.role).toBe('employee');
  });

  it('缺少必填欄位時指出該欄位並標記為 required', async () => {
    const res = await request(app).post('/users').send({ name: '王小明' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ErrorCode.VALIDATION_FAILED);

    const fields: { field: string; code: string }[] = res.body.error.fields;
    const byField = Object.fromEntries(fields.map((f) => [f.field, f.code]));
    expect(byField.email).toBe('required');
    expect(byField.employeeNo).toBe('required');
    expect(byField.hireDate).toBe('required');
  });

  it('欄位格式錯誤時指出該欄位與規則代碼', async () => {
    const res = await request(app).post('/users').send({
      email: 'not-an-email',
      name: '王小明',
      employeeNo: 'E001',
      hireDate: '2024-03-01',
    });
    expect(res.status).toBe(400);
    const fields: { field: string; code: string }[] = res.body.error.fields;
    expect(fields.find((f) => f.field === 'email')?.code).toBe('invalid_email');
  });

  it('長度不足時回報 too_small 並附上下限參數', async () => {
    const res = await request(app).post('/users').send({
      email: 'a@example.com',
      name: '',
      employeeNo: 'E001',
      hireDate: '2024-03-01',
    });
    const fields: { field: string; code: string; params?: { minimum?: number } }[] =
      res.body.error.fields;
    const nameIssue = fields.find((f) => f.field === 'name');
    expect(nameIssue?.code).toBe('too_small_string');
    expect(nameIssue?.params?.minimum).toBe(1);
  });

  it('列舉值不合法時附上可選值清單', async () => {
    const res = await request(app).post('/users').send({
      email: 'a@example.com',
      name: '王小明',
      employeeNo: 'E001',
      hireDate: '2024-03-01',
      role: 'superuser',
    });
    const fields: { field: string; code: string; params?: { options?: string[] } }[] =
      res.body.error.fields;
    const roleIssue = fields.find((f) => f.field === 'role');
    expect(roleIssue?.code).toBe('invalid_enum_value');
    expect(roleIssue?.params?.options).toEqual(['admin', 'employee']);
  });

  it('查詢字串會被轉型並套用預設值', async () => {
    const res = await request(app).get('/users').query({ page: '3' });
    expect(res.status).toBe(200);
    expect(res.body.page).toBe(3);
    expect(res.body.pageSize).toBe(20);
  });

  it('路徑參數不合法時回報該欄位', async () => {
    const res = await request(app).get('/users/not-a-uuid');
    expect(res.status).toBe(400);
    const fields: { field: string; code: string }[] = res.body.error.fields;
    expect(fields.find((f) => f.field === 'id')?.code).toBe('invalid_uuid');
  });

  it('多個來源的問題會一次回報', async () => {
    const res = await request(app).post('/users').send({ role: 'bogus', email: 'bad' });
    const fields: { field: string }[] = res.body.error.fields;
    expect(fields.length).toBeGreaterThan(2);
  });

  it('嚴格模式下多餘欄位會被指出', async () => {
    const res = await request(app).post('/strict').send({ name: 'ok', extra: 1 });
    expect(res.status).toBe(400);
    const fields: { code: string; params?: { keys?: string[] } }[] = res.body.error.fields;
    expect(fields[0]?.code).toBe('unrecognized_keys');
    expect(fields[0]?.params?.keys).toEqual(['extra']);
  });

  it('驗證失敗的回應不含任何顯示文字', async () => {
    const res = await request(app).post('/users').send({ name: '' });
    const json = JSON.stringify(res.body);
    expect(/[\u4e00-\u9fff]/.test(json)).toBe(false);
    expect(json).not.toMatch(/[A-Za-z]+ +[A-Za-z]+/);
  });
});
