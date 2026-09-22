import { ErrorCode } from '@ams/shared';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { hashPassword } from '../lib/password';
import { ACCESS_TOKEN_COOKIE, REFRESH_TOKEN_COOKIE } from '../lib/tokens';
import { cookieHeader, cookieValue, createTestApp } from './app-fixture';
import { closeTestPrisma, resetDatabase } from './db';
import { createUser, createWorkSchedule } from './factories';

const { app, prisma, mailer, env } = createTestApp();

const PASSWORD = 'Passw0rd';

async function createLoginUser(overrides: Record<string, unknown> = {}) {
  const schedule = await createWorkSchedule(prisma);
  const user = await createUser(prisma, { workScheduleId: schedule.id, ...overrides });
  return prisma.user.update({
    where: { id: user.id },
    data: { passwordHash: await hashPassword(PASSWORD) },
  });
}

async function loginAs(email: string, password = PASSWORD) {
  return request(app).post('/api/auth/login').send({ email, password });
}

beforeEach(async () => {
  await resetDatabase(prisma);
  mailer.clear();
});

afterAll(async () => {
  await closeTestPrisma();
});

describe('登入', () => {
  it('以正確帳密登入成功，憑證只出現在 httpOnly cookie', async () => {
    const user = await createLoginUser();
    const res = await loginAs(user.email);

    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe(user.email);
    expect(res.body.user.role).toBe('employee');

    // 回應主體不得含任何 token
    const bodyText = JSON.stringify(res.body);
    expect(bodyText).not.toContain('eyJ');
    expect(bodyText).not.toContain('accessToken');
    expect(bodyText).not.toContain('passwordHash');

    const cookies = res.headers['set-cookie'] as unknown as string[];
    expect(cookies.some((c) => c.startsWith(ACCESS_TOKEN_COOKIE) && c.includes('HttpOnly'))).toBe(
      true,
    );
    expect(cookies.some((c) => c.startsWith(REFRESH_TOKEN_COOKIE) && c.includes('HttpOnly'))).toBe(
      true,
    );
  });

  it('密碼錯誤與帳號不存在回傳完全相同的錯誤代碼', async () => {
    const user = await createLoginUser();

    const wrongPassword = await loginAs(user.email, 'WrongPass1');
    const noSuchUser = await loginAs('nobody@example.com', PASSWORD);

    expect(wrongPassword.status).toBe(401);
    expect(noSuchUser.status).toBe(401);
    expect(wrongPassword.body.error.code).toBe(ErrorCode.INVALID_CREDENTIALS);
    expect(noSuchUser.body.error.code).toBe(ErrorCode.INVALID_CREDENTIALS);
    expect(wrongPassword.body).toEqual(noSuchUser.body);
  });

  it('已停用的帳號無法登入，且不發放任何憑證', async () => {
    const user = await createLoginUser({ status: 'suspended' });
    const res = await loginAs(user.email);

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe(ErrorCode.ACCOUNT_INACTIVE);
    expect(res.headers['set-cookie']).toBeUndefined();
  });

  it('已離職的帳號無法登入', async () => {
    const user = await createLoginUser({ status: 'resigned' });
    const res = await loginAs(user.email);
    expect(res.body.error.code).toBe(ErrorCode.ACCOUNT_INACTIVE);
  });

  it('回應包含語系偏好與是否為主管', async () => {
    const boss = await createLoginUser({ locale: 'en' });
    await createUser(prisma, { managerId: boss.id });

    const res = await loginAs(boss.email);
    expect(res.body.user.locale).toBe('en');
    expect(res.body.user.isManager).toBe(true);
  });
});

describe('登入失敗次數限制', () => {
  it('連續失敗達上限後，即使密碼正確也被拒絕', async () => {
    const user = await createLoginUser();

    for (let i = 0; i < env.LOGIN_MAX_ATTEMPTS; i++) {
      const res = await loginAs(user.email, 'WrongPass1');
      expect(res.body.error.code).toBe(ErrorCode.INVALID_CREDENTIALS);
    }

    const locked = await loginAs(user.email, PASSWORD);
    expect(locked.status).toBe(429);
    expect(locked.body.error.code).toBe(ErrorCode.TOO_MANY_LOGIN_ATTEMPTS);
    expect(locked.body.error.params.retryAfterSeconds).toBeGreaterThan(0);
  });

  it('成功登入後失敗計數歸零', async () => {
    const user = await createLoginUser();

    await loginAs(user.email, 'WrongPass1');
    await loginAs(user.email, 'WrongPass1');
    await loginAs(user.email);

    const reloaded = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(reloaded.failedLoginAttempts).toBe(0);
    expect(reloaded.lockedUntil).toBeNull();
  });

  it('冷卻到期後可再次嘗試', async () => {
    const user = await createLoginUser();
    for (let i = 0; i < env.LOGIN_MAX_ATTEMPTS; i++) await loginAs(user.email, 'WrongPass1');

    // 將鎖定時間調整為已過期
    await prisma.user.update({
      where: { id: user.id },
      data: { lockedUntil: new Date(Date.now() - 1000) },
    });

    const res = await loginAs(user.email);
    expect(res.status).toBe(200);
  });
});

describe('憑證續期與登出', () => {
  it('以續期憑證換發新的存取憑證', async () => {
    const user = await createLoginUser();
    const loginRes = await loginAs(user.email);

    const refreshRes = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', cookieHeader(loginRes.headers));

    expect(refreshRes.status).toBe(200);
    expect(cookieValue(refreshRes.headers, ACCESS_TOKEN_COOKIE)).toBeTruthy();
    expect(refreshRes.body.user.id).toBe(user.id);
  });

  it('續期採輪替：舊的續期憑證立即失效', async () => {
    const user = await createLoginUser();
    const loginRes = await loginAs(user.email);
    const oldCookies = cookieHeader(loginRes.headers);

    await request(app).post('/api/auth/refresh').set('Cookie', oldCookies).expect(200);

    const reuse = await request(app).post('/api/auth/refresh').set('Cookie', oldCookies);
    expect(reuse.status).toBe(401);
    expect(reuse.body.error.code).toBe(ErrorCode.REFRESH_TOKEN_INVALID);
  });

  it('登出後原續期憑證無法再換發', async () => {
    const user = await createLoginUser();
    const loginRes = await loginAs(user.email);
    const cookies = cookieHeader(loginRes.headers);

    await request(app).post('/api/auth/logout').set('Cookie', cookies).expect(204);

    const res = await request(app).post('/api/auth/refresh').set('Cookie', cookies);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe(ErrorCode.REFRESH_TOKEN_INVALID);
  });

  it('續期憑證過期時回傳可與無效區分的錯誤代碼', async () => {
    const user = await createLoginUser();
    const loginRes = await loginAs(user.email);

    await prisma.refreshToken.updateMany({
      where: { userId: user.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    const res = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', cookieHeader(loginRes.headers));
    expect(res.body.error.code).toBe(ErrorCode.REFRESH_TOKEN_EXPIRED);
  });

  it('未帶續期憑證時回傳無效', async () => {
    const res = await request(app).post('/api/auth/refresh');
    expect(res.body.error.code).toBe(ErrorCode.REFRESH_TOKEN_INVALID);
  });
});
