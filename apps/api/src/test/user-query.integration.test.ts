import { ErrorCode } from '@ams/shared';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app';
import { createLogger } from '../lib/logger';
import { hashPassword } from '../lib/password';
import type { MailPort } from '../modules/mail/mail-port';
import { cookieHeader, createTestApp } from './app-fixture';
import { closeTestPrisma, resetDatabase } from './db';
import { testEnv } from './env-fixture';
import { createDepartment, createUser, createWorkSchedule } from './factories';

const { app, prisma } = createTestApp();
const PASSWORD = 'Passw0rd';

async function sessionFor(user: { email: string }) {
  const res = await request(app)
    .post('/api/auth/login')
    .send({ email: user.email, password: PASSWORD });
  return cookieHeader(res.headers);
}

async function withPassword<T extends { id: string }>(user: T): Promise<T> {
  await prisma.user.update({
    where: { id: user.id },
    data: { passwordHash: await hashPassword(PASSWORD) },
  });
  return user;
}

beforeEach(async () => {
  await resetDatabase(prisma);
});

afterAll(async () => {
  await closeTestPrisma();
});

describe('使用者查詢', () => {
  it('支援依部門與狀態篩選並回傳總筆數', async () => {
    const schedule = await createWorkSchedule(prisma, { isDefault: true });
    const dept = await createDepartment(prisma);
    const admin = await withPassword(
      await createUser(prisma, { role: 'admin', workScheduleId: schedule.id }),
    );
    await createUser(prisma, { workScheduleId: schedule.id, departmentId: dept.id });
    await createUser(prisma, { workScheduleId: schedule.id, departmentId: dept.id });
    await createUser(prisma, { workScheduleId: schedule.id, status: 'resigned' });

    const cookies = await sessionFor(admin);

    const byDept = await request(app)
      .get('/api/users')
      .query({ departmentId: dept.id })
      .set('Cookie', cookies);
    expect(byDept.body.total).toBe(2);
    expect(byDept.body.items).toHaveLength(2);

    const active = await request(app)
      .get('/api/users')
      .query({ status: 'active' })
      .set('Cookie', cookies);
    expect(active.body.total).toBe(3);
  });

  it('支援關鍵字搜尋姓名、信箱與員工編號', async () => {
    const schedule = await createWorkSchedule(prisma, { isDefault: true });
    const admin = await withPassword(
      await createUser(prisma, { role: 'admin', workScheduleId: schedule.id }),
    );
    await createUser(prisma, {
      workScheduleId: schedule.id,
      name: '陳大文',
      employeeNo: 'X12345',
    });
    const cookies = await sessionFor(admin);

    const byName = await request(app)
      .get('/api/users')
      .query({ keyword: '大文' })
      .set('Cookie', cookies);
    expect(byName.body.total).toBe(1);

    const byEmployeeNo = await request(app)
      .get('/api/users')
      .query({ keyword: 'X12345' })
      .set('Cookie', cookies);
    expect(byEmployeeNo.body.total).toBe(1);
  });

  it('支援分頁', async () => {
    const schedule = await createWorkSchedule(prisma, { isDefault: true });
    const admin = await withPassword(
      await createUser(prisma, { role: 'admin', workScheduleId: schedule.id }),
    );
    for (let i = 0; i < 5; i++) await createUser(prisma, { workScheduleId: schedule.id });
    const cookies = await sessionFor(admin);

    const page1 = await request(app)
      .get('/api/users')
      .query({ page: 1, pageSize: 2 })
      .set('Cookie', cookies);
    expect(page1.body.items).toHaveLength(2);
    expect(page1.body.total).toBe(6);

    const page3 = await request(app)
      .get('/api/users')
      .query({ page: 3, pageSize: 2 })
      .set('Cookie', cookies);
    expect(page3.body.items).toHaveLength(2);
  });

  it('清單不回傳任何密碼相關欄位', async () => {
    const schedule = await createWorkSchedule(prisma, { isDefault: true });
    const admin = await withPassword(
      await createUser(prisma, { role: 'admin', workScheduleId: schedule.id }),
    );
    const cookies = await sessionFor(admin);

    const res = await request(app).get('/api/users').set('Cookie', cookies);
    const json = JSON.stringify(res.body);
    expect(json).not.toContain('passwordHash');
    expect(json).not.toContain('password');
    expect(res.body.items[0].passwordHash).toBeUndefined();
  });

  it('一般使用者不可列出全部使用者', async () => {
    const schedule = await createWorkSchedule(prisma, { isDefault: true });
    const user = await withPassword(await createUser(prisma, { workScheduleId: schedule.id }));
    const cookies = await sessionFor(user);

    const res = await request(app).get('/api/users').set('Cookie', cookies);
    expect(res.status).toBe(403);
  });
});

describe('單一使用者的可視範圍', () => {
  it('主管可讀取下屬資料，無關者不可', async () => {
    const schedule = await createWorkSchedule(prisma, { isDefault: true });
    const manager = await withPassword(await createUser(prisma, { workScheduleId: schedule.id }));
    const staff = await createUser(prisma, {
      workScheduleId: schedule.id,
      managerId: manager.id,
    });
    const outsider = await createUser(prisma, { workScheduleId: schedule.id });
    const cookies = await sessionFor(manager);

    await request(app)
      .get('/api/users/' + staff.id)
      .set('Cookie', cookies)
      .expect(200);

    const denied = await request(app)
      .get('/api/users/' + outsider.id)
      .set('Cookie', cookies);
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe(ErrorCode.FORBIDDEN);
  });

  it('任何人可讀取自己的資料', async () => {
    const schedule = await createWorkSchedule(prisma, { isDefault: true });
    const user = await withPassword(await createUser(prisma, { workScheduleId: schedule.id }));
    const cookies = await sessionFor(user);

    const res = await request(app)
      .get('/api/users/' + user.id)
      .set('Cookie', cookies);
    expect(res.status).toBe(200);
    expect(res.body.user.id).toBe(user.id);
  });
});

describe('個人資料維護', () => {
  it('可修改自己的姓名與語系', async () => {
    const schedule = await createWorkSchedule(prisma, { isDefault: true });
    const user = await withPassword(await createUser(prisma, { workScheduleId: schedule.id }));
    const cookies = await sessionFor(user);

    const res = await request(app)
      .patch('/api/users/me')
      .set('Cookie', cookies)
      .send({ name: '我的新名字', locale: 'en' });

    expect(res.status).toBe(200);
    expect(res.body.user.name).toBe('我的新名字');
    expect(res.body.user.locale).toBe('en');
  });

  it('一般使用者無法透過個人資料端點提升自己的角色', async () => {
    const schedule = await createWorkSchedule(prisma, { isDefault: true });
    const user = await withPassword(await createUser(prisma, { workScheduleId: schedule.id }));
    const cookies = await sessionFor(user);

    const res = await request(app)
      .patch('/api/users/me')
      .set('Cookie', cookies)
      .send({ name: '嘗試提權', role: 'admin', departmentId: null });

    expect(res.status).toBe(200);
    expect(res.body.user.role).toBe('employee');

    const reloaded = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(reloaded.role).toBe('employee');
  });

  it('語系偏好可透過專用端點單獨更新', async () => {
    const schedule = await createWorkSchedule(prisma, { isDefault: true });
    const user = await withPassword(await createUser(prisma, { workScheduleId: schedule.id }));
    const cookies = await sessionFor(user);

    await request(app)
      .patch('/api/users/me/locale')
      .set('Cookie', cookies)
      .send({ locale: 'en' })
      .expect(200);

    const me = await request(app).get('/api/users/me').set('Cookie', cookies);
    expect(me.body.user.locale).toBe('en');
  });

  it('語系偏好可設為日文並被讀回', async () => {
    const schedule = await createWorkSchedule(prisma, { isDefault: true });
    const user = await withPassword(await createUser(prisma, { workScheduleId: schedule.id }));
    const cookies = await sessionFor(user);

    await request(app)
      .patch('/api/users/me/locale')
      .set('Cookie', cookies)
      .send({ locale: 'ja' })
      .expect(200);

    const me = await request(app).get('/api/users/me').set('Cookie', cookies);
    expect(me.body.user.locale).toBe('ja');
  });

  it('不支援的語系被拒絕，既有偏好不變', async () => {
    const schedule = await createWorkSchedule(prisma, { isDefault: true });
    const user = await withPassword(await createUser(prisma, { workScheduleId: schedule.id }));
    const cookies = await sessionFor(user);

    const res = await request(app)
      .patch('/api/users/me/locale')
      .set('Cookie', cookies)
      .send({ locale: 'ko' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('validation_failed');
    const reloaded = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(reloaded.locale).toBe(user.locale);
  });
});

describe('寄信失敗不回滾業務操作', () => {
  it('通知寄送失敗時使用者仍建立成功', async () => {
    const env = testEnv();
    const logger = createLogger(env);
    // 刻意讓寄信管道拋出，模擬寄送流程整個失效的情況
    const explodingMailer: MailPort = {
      send: async () => {
        throw new Error('寄信管道完全失效');
      },
    };
    const appWithBadMailer = createApp({ env, logger, prisma, mailer: explodingMailer });

    const schedule = await createWorkSchedule(prisma, { isDefault: true });
    const admin = await withPassword(
      await createUser(prisma, { role: 'admin', workScheduleId: schedule.id }),
    );
    const login = await request(appWithBadMailer)
      .post('/api/auth/login')
      .send({ email: admin.email, password: PASSWORD });

    const res = await request(appWithBadMailer)
      .post('/api/users')
      .set('Cookie', cookieHeader(login.headers))
      .send({
        email: 'persists@example.com',
        name: '仍應建立',
        employeeNo: 'E70001',
        hireDate: '2026-03-01',
      });

    /*
     * 寄信在背景進行，因此管道完全失效也不影響這個請求：建立成功就回 201。
     *
     * 這條斷言從 500 改為 201 是規格變更的結果，不是為了讓測試通過而放寬。
     * 舊行為（寄信拋例外 → 請求 500）正是「後端其實成功、前端說失敗」的來源：
     * 使用者已經建立，畫面卻報錯，管理者會重送而撞上電子郵件重複。
     */
    expect(res.status).toBe(201);
    // 不得宣稱寄送成功——此刻郵件才剛排入背景寄送
    expect(res.body.emailDelivery).toEqual({ status: 'queued' });
    // 回應絕不含一次性密碼
    expect(JSON.stringify(res.body)).not.toContain('temporaryPassword');

    const created = await prisma.user.findUnique({ where: { email: 'persists@example.com' } });
    expect(created).not.toBeNull();
    expect(created?.mustChangePassword).toBe(true);
  });
});
