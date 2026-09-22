import { ErrorCode } from '@ams/shared';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { hashPassword } from '../lib/password';
import { cookieHeader, createTestApp } from './app-fixture';
import { closeTestPrisma, resetDatabase } from './db';
import { createDepartment, createUser, createWorkSchedule } from './factories';

const { app, prisma, mailer } = createTestApp();
const PASSWORD = 'Passw0rd';

/** 建立管理者並登入，同時確保系統中存在預設班表。 */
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

const newUser = {
  email: 'newcomer@example.com',
  name: '新進員工',
  employeeNo: 'E90001',
  hireDate: '2026-03-01',
};

beforeEach(async () => {
  await resetDatabase(prisma);
  mailer.clear();
});

afterAll(async () => {
  await closeTestPrisma();
});

describe('新增使用者', () => {
  it('建立成功並標記為必須更改密碼', async () => {
    const { cookies } = await adminSession();

    const res = await request(app).post('/api/users').set('Cookie', cookies).send(newUser);

    expect(res.status).toBe(201);
    expect(res.body.user.email).toBe(newUser.email);
    expect(res.body.user.mustChangePassword).toBe(true);
    expect(res.body.user.status).toBe('active');
    expect(res.body.user.role).toBe('employee');
  });

  it('未指定班表時套用預設班表', async () => {
    const { schedule, cookies } = await adminSession();

    const res = await request(app).post('/api/users').set('Cookie', cookies).send(newUser);
    expect(res.body.user.workScheduleId).toBe(schedule.id);
  });

  it('寄出含一次性密碼的通知信', async () => {
    const { cookies } = await adminSession();
    await request(app).post('/api/users').set('Cookie', cookies).send(newUser).expect(201);

    const mail = mailer.lastTo(newUser.email);
    expect(mail?.template).toBe('account_credentials');
    expect(typeof mail?.data.temporaryPassword).toBe('string');
    expect((mail?.data.temporaryPassword as string).length).toBeGreaterThan(8);
  });

  it('回應與資料庫皆不含一次性密碼', async () => {
    const { cookies } = await adminSession();
    const res = await request(app).post('/api/users').set('Cookie', cookies).send(newUser);

    const temporaryPassword = mailer.lastTo(newUser.email)!.data.temporaryPassword as string;

    expect(JSON.stringify(res.body)).not.toContain(temporaryPassword);
    expect(JSON.stringify(res.body)).not.toContain('passwordHash');

    const stored = await prisma.user.findUniqueOrThrow({ where: { email: newUser.email } });
    expect(stored.passwordHash).not.toBe(temporaryPassword);
    expect(stored.passwordHash.startsWith('$2')).toBe(true);
  });

  it('新使用者可用一次性密碼登入', async () => {
    const { cookies } = await adminSession();
    await request(app).post('/api/users').set('Cookie', cookies).send(newUser).expect(201);
    const temporaryPassword = mailer.lastTo(newUser.email)!.data.temporaryPassword as string;

    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: newUser.email, password: temporaryPassword });

    expect(login.status).toBe(200);
    expect(login.body.user.mustChangePassword).toBe(true);
  });

  it('電子郵件重複時被拒', async () => {
    const { cookies } = await adminSession();
    await request(app).post('/api/users').set('Cookie', cookies).send(newUser).expect(201);

    const res = await request(app)
      .post('/api/users')
      .set('Cookie', cookies)
      .send({ ...newUser, employeeNo: 'E90002' });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe(ErrorCode.EMAIL_ALREADY_EXISTS);
  });

  it('員工編號重複時被拒', async () => {
    const { cookies } = await adminSession();
    await request(app).post('/api/users').set('Cookie', cookies).send(newUser).expect(201);

    const res = await request(app)
      .post('/api/users')
      .set('Cookie', cookies)
      .send({ ...newUser, email: 'other@example.com' });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe(ErrorCode.EMPLOYEE_NO_ALREADY_EXISTS);
  });

  it('一般使用者不可新增使用者', async () => {
    const schedule = await createWorkSchedule(prisma, { isDefault: true });
    const user = await createUser(prisma, { workScheduleId: schedule.id });
    await prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: await hashPassword(PASSWORD) },
    });
    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: user.email, password: PASSWORD });

    const res = await request(app)
      .post('/api/users')
      .set('Cookie', cookieHeader(login.headers))
      .send(newUser);

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe(ErrorCode.FORBIDDEN);
  });

  it('可指定部門與直屬主管', async () => {
    const { admin, cookies } = await adminSession();
    const dept = await createDepartment(prisma, { name: '技術部' });

    const res = await request(app)
      .post('/api/users')
      .set('Cookie', cookies)
      .send({ ...newUser, departmentId: dept.id, managerId: admin.id });

    expect(res.status).toBe(201);
    expect(res.body.user.departmentId).toBe(dept.id);
    expect(res.body.user.managerId).toBe(admin.id);
    expect(res.body.user.departmentName).toBe('技術部');
  });

  it('產生稽核紀錄', async () => {
    const { admin, cookies } = await adminSession();
    const res = await request(app).post('/api/users').set('Cookie', cookies).send(newUser);

    const log = await prisma.auditLog.findFirstOrThrow({
      where: { entityType: 'user', entityId: res.body.user.id },
    });
    expect(log.action).toBe('user_created');
    expect(log.actorId).toBe(admin.id);
  });
});

describe('新增使用者時的特休核給', () => {
  async function seedAnnualLeaveRules() {
    await prisma.annualLeaveTier.createMany({
      data: [
        {
          effectiveFrom: new Date('2017-01-01T00:00:00Z'),
          minServiceMonths: 6,
          maxServiceMonths: 12,
          grantedDays: 3,
        },
        {
          effectiveFrom: new Date('2017-01-01T00:00:00Z'),
          minServiceMonths: 12,
          maxServiceMonths: 24,
          grantedDays: 7,
        },
        {
          effectiveFrom: new Date('2017-01-01T00:00:00Z'),
          minServiceMonths: 24,
          maxServiceMonths: 36,
          grantedDays: 10,
        },
      ],
    });
    await prisma.leaveType.create({ data: { code: 'annual', isSystem: true } });
    await prisma.systemSettings.create({ data: { id: 'singleton' } });
  }

  it('到職日在過去的使用者建立當下即依年資補核給特休', async () => {
    const { cookies } = await adminSession();
    await seedAnnualLeaveRules();

    const res = await request(app)
      .post('/api/users')
      .set('Cookie', cookies)
      .send({ ...newUser, hireDate: '2024-01-15' });
    expect(res.status).toBe(201);

    const balances = await prisma.leaveBalance.findMany({
      where: { userId: res.body.user.id, source: 'statutory' },
      orderBy: { periodStart: 'asc' },
    });
    // 到職 2024-01-15：滿 6 個月、滿 1 年、滿 2 年三個級距皆已達成
    expect(balances.map((b) => b.grantedMinutes)).toEqual([3 * 480, 7 * 480, 10 * 480]);
  });

  it('尚未建立特休假別或級距時仍可建立使用者', async () => {
    const { cookies } = await adminSession();
    const res = await request(app)
      .post('/api/users')
      .set('Cookie', cookies)
      .send({ ...newUser, hireDate: '2020-01-01' });
    expect(res.status).toBe(201);
    expect(await prisma.leaveBalance.count({ where: { userId: res.body.user.id } })).toBe(0);
  });

  it('修正到職日後補核給尚未核給的級距', async () => {
    const { cookies } = await adminSession();
    await seedAnnualLeaveRules();
    const created = await request(app)
      .post('/api/users')
      .set('Cookie', cookies)
      .send({ ...newUser, hireDate: new Date().toISOString().slice(0, 10) });
    expect(created.status).toBe(201);
    expect(await prisma.leaveBalance.count({ where: { userId: created.body.user.id } })).toBe(0);

    const updated = await request(app)
      .patch('/api/users/' + created.body.user.id)
      .set('Cookie', cookies)
      .send({ hireDate: '2025-06-01' });
    expect(updated.status).toBe(200);
    const balances = await prisma.leaveBalance.findMany({
      where: { userId: created.body.user.id },
    });
    // 2025-06-01 到職：已滿 6 個月與 1 年兩個級距
    expect(balances.map((b) => b.grantedMinutes).sort((x, y) => x - y)).toEqual([3 * 480, 7 * 480]);
  });
});
