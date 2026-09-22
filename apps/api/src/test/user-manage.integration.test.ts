import { ErrorCode } from '@ams/shared';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { hashPassword } from '../lib/password';
import { cookieHeader, createTestApp } from './app-fixture';
import { closeTestPrisma, resetDatabase } from './db';
import { createUser, createWorkSchedule } from './factories';

const { app, prisma, mailer } = createTestApp();
const PASSWORD = 'Passw0rd';

async function adminSession() {
  const schedule = await createWorkSchedule(prisma, { isDefault: true });
  const admin = await createUser(prisma, { role: 'admin', workScheduleId: schedule.id });
  await prisma.user.update({
    where: { id: admin.id },
    data: { passwordHash: await hashPassword(PASSWORD) },
  });
  const res = await request(app)
    .post('/api/auth/login')
    .send({ email: admin.email, password: PASSWORD });
  return { admin, schedule, cookies: cookieHeader(res.headers) };
}

beforeEach(async () => {
  await resetDatabase(prisma);
  mailer.clear();
});

afterAll(async () => {
  await closeTestPrisma();
});

describe('重新寄送一次性密碼', () => {
  it('重新寄送後舊的一次性密碼失效', async () => {
    const { cookies } = await adminSession();
    const created = await request(app).post('/api/users').set('Cookie', cookies).send({
      email: 'resend@example.com',
      name: '重送測試',
      employeeNo: 'E80001',
      hireDate: '2026-03-01',
    });

    const oldPassword = mailer.lastTo('resend@example.com')!.data.temporaryPassword as string;
    mailer.clear();

    await request(app)
      .post('/api/users/' + created.body.user.id + '/resend-credentials')
      .set('Cookie', cookies)
      .expect(202);

    const newPassword = mailer.lastTo('resend@example.com')!.data.temporaryPassword as string;
    expect(newPassword).not.toBe(oldPassword);

    const withOld = await request(app)
      .post('/api/auth/login')
      .send({ email: 'resend@example.com', password: oldPassword });
    expect(withOld.status).toBe(401);

    const withNew = await request(app)
      .post('/api/auth/login')
      .send({ email: 'resend@example.com', password: newPassword });
    expect(withNew.status).toBe(200);
  });

  it('已完成首次改密碼的使用者不可重送', async () => {
    const { schedule, cookies } = await adminSession();
    const user = await createUser(prisma, {
      workScheduleId: schedule.id,
      mustChangePassword: false,
    });

    const res = await request(app)
      .post('/api/users/' + user.id + '/resend-credentials')
      .set('Cookie', cookies);

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ErrorCode.CREDENTIALS_RESEND_NOT_APPLICABLE);
  });
});

describe('修改使用者', () => {
  it('可更新姓名、部門與主管', async () => {
    const { admin, schedule, cookies } = await adminSession();
    const user = await createUser(prisma, { workScheduleId: schedule.id });

    const res = await request(app)
      .patch('/api/users/' + user.id)
      .set('Cookie', cookies)
      .send({ name: '改名後', managerId: admin.id });

    expect(res.status).toBe(200);
    expect(res.body.user.name).toBe('改名後');
    expect(res.body.user.managerId).toBe(admin.id);
  });

  it('將使用者的主管設為自己時被拒', async () => {
    const { schedule, cookies } = await adminSession();
    const user = await createUser(prisma, { workScheduleId: schedule.id });

    const res = await request(app)
      .patch('/api/users/' + user.id)
      .set('Cookie', cookies)
      .send({ managerId: user.id });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ErrorCode.MANAGER_CYCLE);
  });

  it('互為主管的設定被拒', async () => {
    const { schedule, cookies } = await adminSession();
    const a = await createUser(prisma, { workScheduleId: schedule.id });
    const b = await createUser(prisma, { workScheduleId: schedule.id, managerId: a.id });

    const res = await request(app)
      .patch('/api/users/' + a.id)
      .set('Cookie', cookies)
      .send({ managerId: b.id });

    expect(res.body.error.code).toBe(ErrorCode.MANAGER_CYCLE);
  });

  it('更深層的管理鏈環路同樣被拒', async () => {
    const { schedule, cookies } = await adminSession();
    const a = await createUser(prisma, { workScheduleId: schedule.id });
    const b = await createUser(prisma, { workScheduleId: schedule.id, managerId: a.id });
    const c = await createUser(prisma, { workScheduleId: schedule.id, managerId: b.id });

    const res = await request(app)
      .patch('/api/users/' + a.id)
      .set('Cookie', cookies)
      .send({ managerId: c.id });

    expect(res.body.error.code).toBe(ErrorCode.MANAGER_CYCLE);
  });

  it('電子郵件改為他人已使用的值時被拒', async () => {
    const { schedule, cookies } = await adminSession();
    const a = await createUser(prisma, { workScheduleId: schedule.id });
    const b = await createUser(prisma, { workScheduleId: schedule.id });

    const res = await request(app)
      .patch('/api/users/' + a.id)
      .set('Cookie', cookies)
      .send({ email: b.email });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe(ErrorCode.EMAIL_ALREADY_EXISTS);
  });

  it('保留自己原本的電子郵件不算重複', async () => {
    const { schedule, cookies } = await adminSession();
    const user = await createUser(prisma, { workScheduleId: schedule.id });

    const res = await request(app)
      .patch('/api/users/' + user.id)
      .set('Cookie', cookies)
      .send({ email: user.email, name: '只改名字' });

    expect(res.status).toBe(200);
  });

  it('降級系統中唯一的在職管理者時被拒', async () => {
    const { admin, cookies } = await adminSession();

    const res = await request(app)
      .patch('/api/users/' + admin.id)
      .set('Cookie', cookies)
      .send({ role: 'employee' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ErrorCode.LAST_ADMIN_PROTECTED);
  });

  it('仍有其他在職管理者時可降級', async () => {
    const { admin, schedule, cookies } = await adminSession();
    await createUser(prisma, { role: 'admin', workScheduleId: schedule.id });

    const res = await request(app)
      .patch('/api/users/' + admin.id)
      .set('Cookie', cookies)
      .send({ role: 'employee' });

    expect(res.status).toBe(200);
    expect(res.body.user.role).toBe('employee');
  });

  it('產生含變更前後值的稽核紀錄', async () => {
    const { schedule, cookies } = await adminSession();
    const user = await createUser(prisma, { workScheduleId: schedule.id });

    await request(app)
      .patch('/api/users/' + user.id)
      .set('Cookie', cookies)
      .send({ name: '改名後' })
      .expect(200);

    const log = await prisma.auditLog.findFirstOrThrow({
      where: { entityType: 'user', entityId: user.id, action: 'user_updated' },
    });
    expect(log.before).not.toBeNull();
    expect(log.after).not.toBeNull();
  });
});
