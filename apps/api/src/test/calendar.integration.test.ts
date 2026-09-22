import { ErrorCode } from '@ams/shared';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { hashPassword } from '../lib/password';
import { cookieHeader, createTestApp } from './app-fixture';
import { closeTestPrisma, resetDatabase } from './db';
import { createUser, createWorkSchedule } from './factories';

const { app, prisma } = createTestApp();
const PASSWORD = 'Passw0rd';

async function adminSession() {
  const schedule = await createWorkSchedule(prisma, { isDefault: true, name: '標準班' });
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

const newSchedule = {
  name: '早班',
  startTime: '08:00',
  endTime: '17:00',
  breakStartTime: '12:00',
  breakEndTime: '13:00',
  lateGraceMinutes: 5,
  earlyLeaveGraceMinutes: 0,
  workdays: [1, 2, 3, 4, 5],
};

beforeEach(async () => {
  await resetDatabase(prisma);
});

afterAll(async () => {
  await closeTestPrisma();
});

describe('班表管理', () => {
  it('建立班表並換算單日應出勤時數', async () => {
    const { cookies } = await adminSession();

    const res = await request(app)
      .post('/api/work-schedules')
      .set('Cookie', cookies)
      .send(newSchedule);

    expect(res.status).toBe(201);
    expect(res.body.schedule.startTime).toBe('08:00');
    expect(res.body.schedule.dailyWorkMinutes).toBe(480);
  });

  it('設定新的預設班表時自動取消舊的', async () => {
    const { schedule, cookies } = await adminSession();

    const created = await request(app)
      .post('/api/work-schedules')
      .set('Cookie', cookies)
      .send({ ...newSchedule, isDefault: true });

    expect(created.body.schedule.isDefault).toBe(true);
    const old = await prisma.workSchedule.findUniqueOrThrow({ where: { id: schedule.id } });
    expect(old.isDefault).toBe(false);
  });

  it('預設班表不可刪除', async () => {
    const { schedule, cookies } = await adminSession();

    const res = await request(app)
      .delete('/api/work-schedules/' + schedule.id)
      .set('Cookie', cookies);

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ErrorCode.DEFAULT_SCHEDULE_PROTECTED);
  });

  it('不可取消唯一預設班表的預設標記', async () => {
    const { schedule, cookies } = await adminSession();

    const res = await request(app)
      .patch('/api/work-schedules/' + schedule.id)
      .set('Cookie', cookies)
      .send({ isDefault: false });

    expect(res.body.error.code).toBe(ErrorCode.DEFAULT_SCHEDULE_PROTECTED);
  });

  it('仍有使用者指派的班表不可刪除', async () => {
    const { cookies } = await adminSession();
    const other = await createWorkSchedule(prisma, { name: '未使用班表' });
    await createUser(prisma, { workScheduleId: other.id });

    const res = await request(app)
      .delete('/api/work-schedules/' + other.id)
      .set('Cookie', cookies);

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe(ErrorCode.SCHEDULE_IN_USE);
    expect(res.body.error.params.assignedUserCount).toBe(1);
  });

  it('無人使用的非預設班表可刪除', async () => {
    const { cookies } = await adminSession();
    const other = await createWorkSchedule(prisma, { name: '未使用班表' });

    await request(app)
      .delete('/api/work-schedules/' + other.id)
      .set('Cookie', cookies)
      .expect(204);
  });

  it('跨日班可建立並正確換算時數', async () => {
    const { cookies } = await adminSession();

    const res = await request(app)
      .post('/api/work-schedules')
      .set('Cookie', cookies)
      // 跨日班的休息落在隔日凌晨，必須一併指定才會落在班次區間內
      .send({
        ...newSchedule,
        name: '大夜班',
        startTime: '22:00',
        endTime: '06:00',
        breakStartTime: '02:00',
        breakEndTime: '03:00',
      });

    expect(res.status).toBe(201);
    expect(res.body.schedule.dailyWorkMinutes).toBe(420);
  });

  it('一般使用者可讀取班表清單但不可建立', async () => {
    const { schedule } = await adminSession();
    const user = await createUser(prisma, { workScheduleId: schedule.id });
    await prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: await hashPassword(PASSWORD) },
    });
    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: user.email, password: PASSWORD });
    const cookies = cookieHeader(login.headers);

    await request(app).get('/api/work-schedules').set('Cookie', cookies).expect(200);

    const res = await request(app)
      .post('/api/work-schedules')
      .set('Cookie', cookies)
      .send(newSchedule);
    expect(res.status).toBe(403);
  });
});

describe('使用者班表指派', () => {
  it('新使用者未指定班表時套用預設班表', async () => {
    const { schedule, cookies } = await adminSession();

    const res = await request(app).post('/api/users').set('Cookie', cookies).send({
      email: 'schedule-default@example.com',
      name: '預設班表測試',
      employeeNo: 'E60001',
      hireDate: '2026-03-01',
    });

    expect(res.status).toBe(201);
    expect(res.body.user.workScheduleId).toBe(schedule.id);
    expect(res.body.user.workScheduleName).toBe('標準班');
  });

  it('可於建立時指定其他班表', async () => {
    const { cookies } = await adminSession();
    const night = await createWorkSchedule(prisma, { name: '大夜班' });

    const res = await request(app).post('/api/users').set('Cookie', cookies).send({
      email: 'night@example.com',
      name: '夜班員工',
      employeeNo: 'E60002',
      hireDate: '2026-03-01',
      workScheduleId: night.id,
    });

    expect(res.body.user.workScheduleId).toBe(night.id);
  });
});
