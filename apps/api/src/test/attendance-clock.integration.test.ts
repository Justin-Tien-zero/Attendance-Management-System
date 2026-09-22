import { ErrorCode } from '@ams/shared';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { hashPassword } from '../lib/password';
import { cookieHeader, createTestApp } from './app-fixture';
import { closeTestPrisma, resetDatabase } from './db';
import { createUser, createWorkSchedule } from './factories';

const { app, prisma } = createTestApp();
const PASSWORD = 'Passw0rd';

async function employeeSession() {
  const schedule = await createWorkSchedule(prisma, { isDefault: true });
  const user = await createUser(prisma, { workScheduleId: schedule.id });
  await prisma.user.update({
    where: { id: user.id },
    data: { passwordHash: await hashPassword(PASSWORD) },
  });
  const res = await request(app)
    .post('/api/auth/login')
    .send({ email: user.email, password: PASSWORD });
  return { user, schedule, cookies: cookieHeader(res.headers) };
}

beforeEach(async () => {
  await resetDatabase(prisma);
});

afterAll(async () => {
  await closeTestPrisma();
});

describe('上班打卡', () => {
  it('首次打卡建立當日紀錄並記錄來源 IP', async () => {
    const { user, cookies } = await employeeSession();

    const res = await request(app)
      .post('/api/attendance/clock-in')
      .set('Cookie', cookies)
      .set('X-Forwarded-For', '203.0.113.7');

    expect(res.status).toBe(201);
    expect(res.body.record.userId).toBe(user.id);
    expect(res.body.record.clockInAt).not.toBeNull();
    expect(res.body.record.clockInIp).toBe('203.0.113.7');
    expect(res.body.record.clockOutAt).toBeNull();
  });

  it('重複上班打卡被拒，且原時間未被覆寫', async () => {
    const { cookies } = await employeeSession();
    const first = await request(app).post('/api/attendance/clock-in').set('Cookie', cookies);

    const second = await request(app).post('/api/attendance/clock-in').set('Cookie', cookies);
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe(ErrorCode.ALREADY_CLOCKED_IN);

    const records = await prisma.attendanceRecord.findMany();
    expect(records).toHaveLength(1);
    expect(records[0]?.clockInAt?.toISOString()).toBe(first.body.record.clockInAt);
  });

  it('打卡時間以伺服器為準，請求主體的時間被忽略', async () => {
    const { cookies } = await employeeSession();
    const before = Date.now();
    const res = await request(app)
      .post('/api/attendance/clock-in')
      .set('Cookie', cookies)
      .send({ clockInAt: '2000-01-01T00:00:00Z' });

    const at = new Date(res.body.record.clockInAt).getTime();
    expect(at).toBeGreaterThanOrEqual(before - 1000);
    expect(at).toBeLessThanOrEqual(Date.now() + 1000);
  });

  it('強制改密碼狀態下不可打卡', async () => {
    const { user } = await employeeSession();
    await prisma.user.update({ where: { id: user.id }, data: { mustChangePassword: true } });
    const relogin = await request(app)
      .post('/api/auth/login')
      .send({ email: user.email, password: PASSWORD });

    const res = await request(app)
      .post('/api/attendance/clock-in')
      .set('Cookie', cookieHeader(relogin.headers));
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe(ErrorCode.PASSWORD_CHANGE_REQUIRED);
  });
});

describe('下班打卡', () => {
  it('未上班即下班打卡被拒', async () => {
    const { cookies } = await employeeSession();
    const res = await request(app).post('/api/attendance/clock-out').set('Cookie', cookies);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ErrorCode.NOT_CLOCKED_IN);
  });

  it('正常下班打卡後計算工作時數', async () => {
    const { cookies } = await employeeSession();
    await request(app).post('/api/attendance/clock-in').set('Cookie', cookies).expect(201);

    const res = await request(app).post('/api/attendance/clock-out').set('Cookie', cookies);
    expect(res.status).toBe(200);
    expect(res.body.record.clockOutAt).not.toBeNull();
    expect(typeof res.body.record.workMinutes).toBe('number');
  });

  it('重複下班打卡以最後一次為準', async () => {
    const { cookies } = await employeeSession();
    await request(app).post('/api/attendance/clock-in').set('Cookie', cookies);
    const first = await request(app).post('/api/attendance/clock-out').set('Cookie', cookies);
    await new Promise((r) => setTimeout(r, 20));
    const second = await request(app).post('/api/attendance/clock-out').set('Cookie', cookies);

    expect(second.status).toBe(200);
    expect(new Date(second.body.record.clockOutAt).getTime()).toBeGreaterThan(
      new Date(first.body.record.clockOutAt).getTime(),
    );
    expect(await prisma.attendanceRecord.count()).toBe(1);
  });
});

describe('當日打卡狀態', () => {
  it('未打卡時可執行的動作為上班打卡', async () => {
    const { cookies } = await employeeSession();
    const res = await request(app).get('/api/attendance/today').set('Cookie', cookies);
    expect(res.body.nextAction).toBe('clock_in');
    expect(res.body.clockInAt).toBeNull();
  });

  it('已上班未下班時可執行的動作為下班打卡', async () => {
    const { cookies } = await employeeSession();
    await request(app).post('/api/attendance/clock-in').set('Cookie', cookies);

    const res = await request(app).get('/api/attendance/today').set('Cookie', cookies);
    expect(res.body.nextAction).toBe('clock_out');
    expect(res.body.clockInAt).not.toBeNull();
  });

  it('完成上下班打卡後沒有可執行的動作', async () => {
    const { cookies } = await employeeSession();
    await request(app).post('/api/attendance/clock-in').set('Cookie', cookies);
    await request(app).post('/api/attendance/clock-out').set('Cookie', cookies);

    const res = await request(app).get('/api/attendance/today').set('Cookie', cookies);
    expect(res.body.nextAction).toBeNull();
  });
});
