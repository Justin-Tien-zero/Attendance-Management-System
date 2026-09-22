import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { hashPassword } from '../lib/password';
import { cookieHeader, createTestApp } from './app-fixture';
import { closeTestPrisma, resetDatabase } from './db';
import { createUser, createWorkSchedule } from './factories';

const { app, prisma } = createTestApp();
const PASSWORD = 'Passw0rd';

async function loginAs(role: 'admin' | 'employee') {
  const schedule = await createWorkSchedule(prisma);
  const u = await createUser(prisma, { role, workScheduleId: schedule.id });
  await prisma.user.update({
    where: { id: u.id },
    data: { passwordHash: await hashPassword(PASSWORD) },
  });
  const res = await request(app)
    .post('/api/auth/login')
    .send({ email: u.email, password: PASSWORD });
  return { user: u, cookies: cookieHeader(res.headers) };
}

beforeEach(async () => {
  await resetDatabase(prisma);
});

afterAll(async () => {
  await closeTestPrisma();
});

describe('系統設定', () => {
  it('首次讀取時以預設值建立單列設定', async () => {
    const { cookies } = await loginAs('employee');
    const res = await request(app).get('/api/settings').set('Cookie', cookies);
    expect(res.status).toBe(200);
    expect(res.body.settings.overtimeMonthlyLimitMinutes).toBe(2760);
    expect(res.body.settings.annualLeaveExpiryMode).toBe('defer');
  });

  it('管理者修改後即時套用並留稽核；一般使用者不可修改', async () => {
    const { user, cookies } = await loginAs('admin');
    const res = await request(app)
      .patch('/api/settings')
      .set('Cookie', cookies)
      .send({ overtimeDailyLimitMinutes: 300, deputyRequired: false });
    expect(res.status).toBe(200);
    expect(res.body.settings.overtimeDailyLimitMinutes).toBe(300);
    expect(res.body.settings.deputyRequired).toBe(false);
    expect(res.body.settings.updatedByName).toBe(user.name);

    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'settings_updated' } });
    expect(audit.actorId).toBe(user.id);

    const emp = await loginAs('employee');
    const denied = await request(app)
      .patch('/api/settings')
      .set('Cookie', emp.cookies)
      .send({ deputyRequired: true });
    expect(denied.status).toBe(403);
  });
});
