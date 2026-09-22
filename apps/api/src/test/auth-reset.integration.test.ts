import { ErrorCode } from '@ams/shared';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { hashPassword } from '../lib/password';
import { hashToken } from '../lib/tokens';
import { cookieHeader, createTestApp } from './app-fixture';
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

/** 觸發忘記密碼並從寄出的信件取出重設權杖。 */
async function requestResetToken(email: string): Promise<string> {
  await request(app).post('/api/auth/forgot-password').send({ email });
  const mail = mailer.lastTo(email);
  if (!mail) throw new Error('沒有寄出重設信');
  return new URL(mail.data.resetUrl as string).searchParams.get('token')!;
}

beforeEach(async () => {
  await resetDatabase(prisma);
  mailer.clear();
});

afterAll(async () => {
  await closeTestPrisma();
});

describe('忘記密碼', () => {
  it('對不存在的信箱請求重設，回應與存在時完全相同且不寄信', async () => {
    const user = await createLoginUser();

    const existing = await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: user.email });
    const missing = await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: 'nobody@example.com' });

    expect(existing.status).toBe(missing.status);
    expect(existing.body).toEqual(missing.body);

    expect(mailer.sent.filter((m) => m.to === 'nobody@example.com')).toHaveLength(0);
    expect(mailer.lastTo(user.email)?.template).toBe('password_reset');
  });

  it('重設權杖以雜湊形式儲存，明文不落地', async () => {
    const user = await createLoginUser();
    const token = await requestResetToken(user.email);

    const stored = await prisma.passwordToken.findFirstOrThrow({ where: { userId: user.id } });
    expect(stored.tokenHash).not.toBe(token);
    expect(stored.tokenHash).toBe(hashToken(token));
  });

  it('權杖具有設定的有效期', async () => {
    const user = await createLoginUser();
    await requestResetToken(user.email);

    const stored = await prisma.passwordToken.findFirstOrThrow({ where: { userId: user.id } });
    const hours = (stored.expiresAt.getTime() - Date.now()) / 3_600_000;
    expect(hours).toBeGreaterThan(env.PASSWORD_RESET_TTL_HOURS - 0.5);
    expect(hours).toBeLessThanOrEqual(env.PASSWORD_RESET_TTL_HOURS);
  });

  it('已停用帳號的重設請求不寄信', async () => {
    const user = await createLoginUser({ status: 'suspended' });
    await request(app).post('/api/auth/forgot-password').send({ email: user.email });
    expect(mailer.lastTo(user.email)).toBeUndefined();
  });
});

describe('以權杖重設密碼', () => {
  it('以有效權杖設定新密碼後可用新密碼登入', async () => {
    const user = await createLoginUser();
    const token = await requestResetToken(user.email);

    await request(app)
      .post('/api/auth/reset-password')
      .send({ token, newPassword: 'ResetPass99' })
      .expect(204);

    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: user.email, password: 'ResetPass99' });
    expect(login.status).toBe(200);
  });

  it('權杖僅能使用一次', async () => {
    const user = await createLoginUser();
    const token = await requestResetToken(user.email);

    await request(app)
      .post('/api/auth/reset-password')
      .send({ token, newPassword: 'ResetPass99' })
      .expect(204);

    const reuse = await request(app)
      .post('/api/auth/reset-password')
      .send({ token, newPassword: 'AnotherPass9' });
    expect(reuse.status).toBe(400);
    expect(reuse.body.error.code).toBe(ErrorCode.RESET_TOKEN_INVALID);
  });

  it('過期的權杖回傳可與無效區分的錯誤代碼', async () => {
    const user = await createLoginUser();
    const token = await requestResetToken(user.email);

    await prisma.passwordToken.updateMany({
      where: { userId: user.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    const res = await request(app)
      .post('/api/auth/reset-password')
      .send({ token, newPassword: 'ResetPass99' });
    expect(res.body.error.code).toBe(ErrorCode.RESET_TOKEN_EXPIRED);
  });

  it('偽造的權杖被拒絕', async () => {
    const res = await request(app)
      .post('/api/auth/reset-password')
      .send({ token: 'forged-token-value', newPassword: 'ResetPass99' });
    expect(res.body.error.code).toBe(ErrorCode.RESET_TOKEN_INVALID);
  });

  it('新密碼不可與舊密碼相同', async () => {
    const user = await createLoginUser();
    const token = await requestResetToken(user.email);

    const res = await request(app)
      .post('/api/auth/reset-password')
      .send({ token, newPassword: PASSWORD });
    expect(res.body.error.code).toBe(ErrorCode.PASSWORD_SAME_AS_OLD);
  });

  it('重設成功後所有既有工作階段失效', async () => {
    const user = await createLoginUser();
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email: user.email, password: PASSWORD });
    const cookies = cookieHeader(loginRes.headers);

    const token = await requestResetToken(user.email);
    await request(app)
      .post('/api/auth/reset-password')
      .send({ token, newPassword: 'ResetPass99' })
      .expect(204);

    const res = await request(app).post('/api/auth/refresh').set('Cookie', cookies);
    expect(res.status).toBe(401);
  });

  it('重設密碼同時解除登入失敗鎖定', async () => {
    const user = await createLoginUser();
    for (let i = 0; i < env.LOGIN_MAX_ATTEMPTS; i++) {
      await request(app).post('/api/auth/login').send({ email: user.email, password: 'Wrong1234' });
    }

    const token = await requestResetToken(user.email);
    await request(app)
      .post('/api/auth/reset-password')
      .send({ token, newPassword: 'ResetPass99' })
      .expect(204);

    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: user.email, password: 'ResetPass99' });
    expect(login.status).toBe(200);
  });

  it('重設後清除強制更改密碼的標記', async () => {
    const user = await createLoginUser({ mustChangePassword: true });
    const token = await requestResetToken(user.email);

    await request(app)
      .post('/api/auth/reset-password')
      .send({ token, newPassword: 'ResetPass99' })
      .expect(204);

    const reloaded = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(reloaded.mustChangePassword).toBe(false);
  });
});
