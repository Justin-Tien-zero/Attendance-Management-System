import { ErrorCode } from '@ams/shared';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { hashPassword } from '../lib/password';
import { cookieHeader, createTestApp } from './app-fixture';
import { closeTestPrisma, resetDatabase } from './db';
import {
  createAttendanceRecord,
  createDepartment,
  createUser,
  createWorkSchedule,
} from './factories';

const { app, prisma } = createTestApp();
const PASSWORD = 'Passw0rd';

async function loginAs(user: { id: string; email: string }) {
  await prisma.user.update({
    where: { id: user.id },
    data: { passwordHash: await hashPassword(PASSWORD) },
  });
  const res = await request(app)
    .post('/api/auth/login')
    .send({ email: user.email, password: PASSWORD });
  return cookieHeader(res.headers);
}

/** 建立主管、下屬、無關同事，各有一筆三月的打卡紀錄。 */
async function buildOrg() {
  const schedule = await createWorkSchedule(prisma, { isDefault: true });
  const dept = await createDepartment(prisma, { name: '技術部' });
  const manager = await createUser(prisma, { workScheduleId: schedule.id, departmentId: dept.id });
  const staff = await createUser(prisma, {
    workScheduleId: schedule.id,
    managerId: manager.id,
    departmentId: dept.id,
  });
  const outsider = await createUser(prisma, { workScheduleId: schedule.id });
  const admin = await createUser(prisma, { role: 'admin', workScheduleId: schedule.id });

  await createAttendanceRecord(prisma, manager.id, '2026-03-02', { status: 'normal' });
  await createAttendanceRecord(prisma, staff.id, '2026-03-02', { status: 'late' });
  await createAttendanceRecord(prisma, staff.id, '2026-03-03', { status: 'normal' });
  await createAttendanceRecord(prisma, outsider.id, '2026-03-02', { status: 'late' });

  return { manager, staff, outsider, admin, dept };
}

const march = { from: '2026-03-01', to: '2026-03-31' };

beforeEach(async () => {
  await resetDatabase(prisma);
});

afterAll(async () => {
  await closeTestPrisma();
});

describe('個人出勤查詢', () => {
  it('回傳區間內自己的紀錄', async () => {
    const { staff } = await buildOrg();
    const cookies = await loginAs(staff);

    const res = await request(app).get('/api/attendance/me').query(march).set('Cookie', cookies);
    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(2);
    expect(res.body.items.map((r: { workDate: string }) => r.workDate)).toEqual([
      '2026-03-02',
      '2026-03-03',
    ]);
  });
});

describe('部門出勤查詢的可視範圍', () => {
  it('主管只看得到自己與管理鏈下層的紀錄', async () => {
    const { manager, staff } = await buildOrg();
    const cookies = await loginAs(manager);

    const res = await request(app).get('/api/attendance').query(march).set('Cookie', cookies);
    expect(res.status).toBe(200);
    const userIds = new Set(res.body.items.map((r: { userId: string }) => r.userId));
    expect(userIds).toEqual(new Set([manager.id, staff.id]));
    expect(res.body.total).toBe(3);
  });

  it('管理者看得到全部', async () => {
    const { admin } = await buildOrg();
    const cookies = await loginAs(admin);

    const res = await request(app).get('/api/attendance').query(march).set('Cookie', cookies);
    expect(res.body.total).toBe(4);
  });

  it('可依狀態篩選', async () => {
    const { manager } = await buildOrg();
    const cookies = await loginAs(manager);

    const res = await request(app)
      .get('/api/attendance')
      .query({ ...march, status: 'late' })
      .set('Cookie', cookies);
    expect(res.body.total).toBe(1);
    expect(res.body.items[0].status).toBe('late');
  });

  it('查詢管理鏈外的使用者被拒', async () => {
    const { manager, outsider } = await buildOrg();
    const cookies = await loginAs(manager);

    const res = await request(app)
      .get('/api/attendance')
      .query({ ...march, userId: outsider.id })
      .set('Cookie', cookies);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe(ErrorCode.FORBIDDEN);
  });

  it('無下屬的一般使用者只看得到自己', async () => {
    const { outsider } = await buildOrg();
    const cookies = await loginAs(outsider);

    const res = await request(app).get('/api/attendance').query(march).set('Cookie', cookies);
    expect(res.body.total).toBe(1);
    expect(res.body.items[0].userId).toBe(outsider.id);
  });

  it('支援分頁與部門篩選', async () => {
    const { admin, dept } = await buildOrg();
    const cookies = await loginAs(admin);

    const res = await request(app)
      .get('/api/attendance')
      .query({ ...march, departmentId: dept.id, page: 1, pageSize: 2 })
      .set('Cookie', cookies);
    expect(res.body.total).toBe(3);
    expect(res.body.items).toHaveLength(2);
    expect(res.body.items[0].userName).toBeTruthy();
  });
});
