import { ErrorCode } from '@ams/shared';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from '../lib/password';
import { cookieHeader, createTestApp } from './app-fixture';
import { closeTestPrisma, resetDatabase } from './db';
import { createUser, createWorkSchedule } from './factories';

const { app, prisma, mailer } = createTestApp();

const PASSWORD = 'Passw0rd';

async function createLoginUser(overrides: Record<string, unknown> = {}) {
  const schedule = await createWorkSchedule(prisma);
  const user = await createUser(prisma, { workScheduleId: schedule.id, ...overrides });
  return prisma.user.update({
    where: { id: user.id },
    data: { passwordHash: await hashPassword(PASSWORD) },
  });
}

async function loginCookies(email: string, password = PASSWORD) {
  const res = await request(app).post('/api/auth/login').send({ email, password });
  return cookieHeader(res.headers);
}

beforeEach(async () => {
  await resetDatabase(prisma);
  mailer.clear();
});

afterAll(async () => {
  await closeTestPrisma();
});

describe('認證與授權 middleware', () => {
  it('未帶憑證存取受保護端點回傳未認證', async () => {
    const res = await request(app).get('/api/mail/logs');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe(ErrorCode.UNAUTHENTICATED);
  });

  it('憑證無效時同樣回傳未認證', async () => {
    const res = await request(app).get('/api/mail/logs').set('Cookie', 'ams_access_token=bogus');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe(ErrorCode.UNAUTHENTICATED);
  });

  it('一般使用者存取管理者端點回傳權限不足，且與未認證代碼不同', async () => {
    const user = await createLoginUser({ role: 'employee' });
    const cookies = await loginCookies(user.email);

    const res = await request(app).get('/api/mail/logs').set('Cookie', cookies);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe(ErrorCode.FORBIDDEN);
    expect(res.body.error.code).not.toBe(ErrorCode.UNAUTHENTICATED);
  });

  it('管理者可存取管理者端點', async () => {
    const admin = await createLoginUser({ role: 'admin' });
    const cookies = await loginCookies(admin.email);

    const res = await request(app).get('/api/mail/logs').set('Cookie', cookies);
    expect(res.status).toBe(200);
  });
});

describe('強制更改密碼的攔截', () => {
  it('該狀態下存取業務端點被拒', async () => {
    const admin = await createLoginUser({ role: 'admin', mustChangePassword: true });
    const cookies = await loginCookies(admin.email);

    const res = await request(app).get('/api/mail/logs').set('Cookie', cookies);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe(ErrorCode.PASSWORD_CHANGE_REQUIRED);
  });

  it('該狀態下仍可讀取自己的身分與登出', async () => {
    const user = await createLoginUser({ mustChangePassword: true });
    const cookies = await loginCookies(user.email);

    const me = await request(app).get('/api/auth/me').set('Cookie', cookies);
    expect(me.status).toBe(200);
    expect(me.body.user.mustChangePassword).toBe(true);

    await request(app).post('/api/auth/logout').set('Cookie', cookies).expect(204);
  });

  it('完成更改密碼後標記被清除，可正常存取其他功能', async () => {
    const admin = await createLoginUser({ role: 'admin', mustChangePassword: true });
    const cookies = await loginCookies(admin.email);

    const change = await request(app)
      .post('/api/auth/change-password')
      .set('Cookie', cookies)
      .send({ currentPassword: PASSWORD, newPassword: 'BrandNew99' });

    expect(change.status).toBe(200);
    expect(change.body.user.mustChangePassword).toBe(false);

    const newCookies = cookieHeader(change.headers);
    const res = await request(app).get('/api/mail/logs').set('Cookie', newCookies);
    expect(res.status).toBe(200);
  });
});

describe('自行變更密碼', () => {
  it('目前密碼錯誤時被拒', async () => {
    const user = await createLoginUser();
    const cookies = await loginCookies(user.email);

    const res = await request(app)
      .post('/api/auth/change-password')
      .set('Cookie', cookies)
      .send({ currentPassword: 'NotMyPass1', newPassword: 'BrandNew99' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ErrorCode.CURRENT_PASSWORD_INCORRECT);
  });

  it('新密碼不可與目前密碼相同', async () => {
    const user = await createLoginUser();
    const cookies = await loginCookies(user.email);

    const res = await request(app)
      .post('/api/auth/change-password')
      .set('Cookie', cookies)
      .send({ currentPassword: PASSWORD, newPassword: PASSWORD });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ErrorCode.VALIDATION_FAILED);
  });

  it('新密碼不符強度規則時指出該欄位', async () => {
    const user = await createLoginUser();
    const cookies = await loginCookies(user.email);

    const res = await request(app)
      .post('/api/auth/change-password')
      .set('Cookie', cookies)
      .send({ currentPassword: PASSWORD, newPassword: 'short' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ErrorCode.VALIDATION_FAILED);
    expect(res.body.error.fields.some((f: { field: string }) => f.field === 'newPassword')).toBe(
      true,
    );
  });

  it('變更成功後其他裝置的工作階段失效，但目前這個保留', async () => {
    const user = await createLoginUser();
    const deviceA = await loginCookies(user.email);
    const deviceB = await loginCookies(user.email);

    await request(app)
      .post('/api/auth/change-password')
      .set('Cookie', deviceA)
      .send({ currentPassword: PASSWORD, newPassword: 'BrandNew99' })
      .expect(200);

    const bRefresh = await request(app).post('/api/auth/refresh').set('Cookie', deviceB);
    expect(bRefresh.status).toBe(401);

    const aRefresh = await request(app).post('/api/auth/refresh').set('Cookie', deviceA);
    expect(aRefresh.status).toBe(200);
  });

  it('密碼確實被更新為新值', async () => {
    const user = await createLoginUser();
    const cookies = await loginCookies(user.email);

    await request(app)
      .post('/api/auth/change-password')
      .set('Cookie', cookies)
      .send({ currentPassword: PASSWORD, newPassword: 'BrandNew99' })
      .expect(200);

    const reloaded = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(await verifyPassword('BrandNew99', reloaded.passwordHash)).toBe(true);
    expect(await verifyPassword(PASSWORD, reloaded.passwordHash)).toBe(false);
  });
});
