import { ErrorCode, Gender } from '@ams/shared';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { hashPassword } from '../lib/password';
import { cookieHeader, createTestApp } from './app-fixture';
import { closeTestPrisma, resetDatabase } from './db';
import { createUser, createWorkSchedule } from './factories';

/**
 * 性別與離職日：儀表板的 Diversity 與 Attrition Rate 所依賴的兩個欄位。
 *
 * 離職日的一致性由應用層維護而非資料庫約束，因此這裡是它唯一的防線。
 */

const { app, prisma } = createTestApp();
const PASSWORD = 'Passw0rd';

async function session(role: 'admin' | 'employee') {
  const schedule = await createWorkSchedule(prisma, { isDefault: true });
  const user = await createUser(prisma, { role, workScheduleId: schedule.id });
  await prisma.user.update({
    where: { id: user.id },
    data: { passwordHash: await hashPassword(PASSWORD) },
  });
  const res = await request(app)
    .post('/api/auth/login')
    .send({ email: user.email, password: PASSWORD });
  return { user, schedule, cookies: cookieHeader(res.headers) };
}

function newUserPayload(overrides: Record<string, unknown> = {}) {
  const n = Math.random().toString(36).slice(2, 8);
  return {
    email: `hr-${n}@example.com`,
    name: '人資測試員',
    employeeNo: 'HR' + n.toUpperCase(),
    hireDate: '2025-03-01',
    ...overrides,
  };
}

beforeEach(async () => {
  await resetDatabase(prisma);
});

afterAll(async () => {
  await closeTestPrisma();
});

describe('性別', () => {
  it('未提供時為未揭露', async () => {
    const { cookies } = await session('admin');

    const res = await request(app).post('/api/users').set('Cookie', cookies).send(newUserPayload());

    expect(res.status).toBe(201);
    expect(res.body.user.gender).toBe(Gender.UNDISCLOSED);
  });

  it('可於建立時指定', async () => {
    const { cookies } = await session('admin');

    const res = await request(app)
      .post('/api/users')
      .set('Cookie', cookies)
      .send(newUserPayload({ gender: Gender.FEMALE }));

    expect(res.status).toBe(201);
    expect(res.body.user.gender).toBe(Gender.FEMALE);
  });

  it('允許值以外的性別被拒絕', async () => {
    const { cookies } = await session('admin');

    const res = await request(app)
      .post('/api/users')
      .set('Cookie', cookies)
      .send(newUserPayload({ gender: 'unknown' }));

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ErrorCode.VALIDATION_FAILED);
  });

  it('管理者可修改他人的性別', async () => {
    const { schedule, cookies } = await session('admin');
    const target = await createUser(prisma, { workScheduleId: schedule.id });

    const res = await request(app)
      .patch('/api/users/' + target.id)
      .set('Cookie', cookies)
      .send({ gender: Gender.OTHER });

    expect(res.status).toBe(200);
    expect(res.body.user.gender).toBe(Gender.OTHER);
  });

  it('一般使用者無法修改自己的性別', async () => {
    const { user, cookies } = await session('employee');

    const res = await request(app)
      .patch('/api/users/me')
      .set('Cookie', cookies)
      .send({ name: '改過的名字', gender: Gender.MALE });

    expect(res.status).toBe(200);
    const after = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(after.name).toBe('改過的名字');
    expect(after.gender).toBe(Gender.UNDISCLOSED);
  });
});

describe('離職日', () => {
  it('狀態改為離職時必須提供離職日', async () => {
    const { schedule, cookies } = await session('admin');
    const target = await createUser(prisma, { workScheduleId: schedule.id });

    const res = await request(app)
      .post('/api/users/' + target.id + '/status')
      .set('Cookie', cookies)
      .send({ status: 'resigned' });

    expect(res.body.error.code).toBe(ErrorCode.TERMINATION_DATE_REQUIRED);
  });

  it('離職日不得早於到職日', async () => {
    const { schedule, cookies } = await session('admin');
    const target = await createUser(prisma, {
      workScheduleId: schedule.id,
      hireDate: new Date('2025-06-01T00:00:00.000Z'),
    });

    const res = await request(app)
      .post('/api/users/' + target.id + '/status')
      .set('Cookie', cookies)
      .send({ status: 'resigned', terminationDate: '2025-05-31' });

    expect(res.body.error.code).toBe(ErrorCode.TERMINATION_DATE_BEFORE_HIRE_DATE);
    expect(res.body.error.params.hireDate).toBe('2025-06-01');
  });

  it('離職成功時記錄離職日', async () => {
    const { schedule, cookies } = await session('admin');
    const target = await createUser(prisma, {
      workScheduleId: schedule.id,
      hireDate: new Date('2025-06-01T00:00:00.000Z'),
    });

    const res = await request(app)
      .post('/api/users/' + target.id + '/status')
      .set('Cookie', cookies)
      .send({ status: 'resigned', terminationDate: '2026-03-31' });

    expect(res.status).toBe(200);
    expect(res.body.user.status).toBe('resigned');
    expect(res.body.user.terminationDate).toBe('2026-03-31');
  });

  it('離職日可以是未來，供預先登記', async () => {
    const { schedule, cookies } = await session('admin');
    const target = await createUser(prisma, { workScheduleId: schedule.id });

    const res = await request(app)
      .post('/api/users/' + target.id + '/status')
      .set('Cookie', cookies)
      .send({ status: 'resigned', terminationDate: '2099-12-31' });

    expect(res.status).toBe(200);
    expect(res.body.user.terminationDate).toBe('2099-12-31');
  });

  it('復職時離職日被清除', async () => {
    const { schedule, cookies } = await session('admin');
    const target = await createUser(prisma, { workScheduleId: schedule.id });

    await request(app)
      .post('/api/users/' + target.id + '/status')
      .set('Cookie', cookies)
      .send({ status: 'resigned', terminationDate: '2026-03-31' });

    const res = await request(app)
      .post('/api/users/' + target.id + '/status')
      .set('Cookie', cookies)
      .send({ status: 'active' });

    expect(res.status).toBe(200);
    expect(res.body.user.terminationDate).toBeNull();
  });

  it('停用（非離職）不會寫入離職日', async () => {
    const { schedule, cookies } = await session('admin');
    const target = await createUser(prisma, { workScheduleId: schedule.id });

    const res = await request(app)
      .post('/api/users/' + target.id + '/status')
      .set('Cookie', cookies)
      .send({ status: 'suspended', terminationDate: '2026-03-31' });

    expect(res.status).toBe(200);
    expect(res.body.user.terminationDate).toBeNull();
  });
});

describe('使用者查詢回應', () => {
  it('詳情包含性別與離職日，且不含密碼欄位', async () => {
    const { schedule, cookies } = await session('admin');
    const target = await createUser(prisma, { workScheduleId: schedule.id });

    const res = await request(app)
      .get('/api/users/' + target.id)
      .set('Cookie', cookies);

    expect(res.status).toBe(200);
    expect(res.body.user).toHaveProperty('gender');
    expect(res.body.user).toHaveProperty('terminationDate');
    expect(res.body.user).not.toHaveProperty('passwordHash');
  });
});

describe('班表代碼', () => {
  const schedulePayload = (overrides: Record<string, unknown> = {}) => ({
    name: '測試班' + Math.random().toString(36).slice(2, 6),
    startTime: '09:00',
    endTime: '18:00',
    breakStartTime: '12:00',
    breakEndTime: '13:00',
    lateGraceMinutes: 10,
    earlyLeaveGraceMinutes: 0,
    workdays: [1, 2, 3, 4, 5],
    ...overrides,
  });

  it('可建立帶代碼的班表，查詢時回傳該代碼', async () => {
    const { cookies } = await session('admin');

    const created = await request(app)
      .post('/api/work-schedules')
      .set('Cookie', cookies)
      .send(schedulePayload({ code: 'X1' }));

    expect(created.status).toBe(201);
    expect(created.body.schedule.code).toBe('X1');

    const list = await request(app).get('/api/work-schedules').set('Cookie', cookies);
    expect(list.body.items.some((s: { code: string | null }) => s.code === 'X1')).toBe(true);
  });

  it('代碼重複時被拒絕', async () => {
    const { cookies } = await session('admin');

    await request(app)
      .post('/api/work-schedules')
      .set('Cookie', cookies)
      .send(schedulePayload({ code: 'DUP' }));

    const res = await request(app)
      .post('/api/work-schedules')
      .set('Cookie', cookies)
      .send(schedulePayload({ code: 'DUP' }));

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe(ErrorCode.SCHEDULE_CODE_DUPLICATED);
    expect(res.body.error.params.code).toBe('DUP');
  });

  it('代碼可留空，且多份留空的班表可並存', async () => {
    const { cookies } = await session('admin');

    const a = await request(app)
      .post('/api/work-schedules')
      .set('Cookie', cookies)
      .send(schedulePayload());
    const b = await request(app)
      .post('/api/work-schedules')
      .set('Cookie', cookies)
      .send(schedulePayload());

    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(a.body.schedule.code).toBeNull();
    expect(b.body.schedule.code).toBeNull();
  });

  it('修改時代碼撞到別人也會被拒絕', async () => {
    const { cookies } = await session('admin');

    await request(app)
      .post('/api/work-schedules')
      .set('Cookie', cookies)
      .send(schedulePayload({ code: 'TAKEN' }));
    const other = await request(app)
      .post('/api/work-schedules')
      .set('Cookie', cookies)
      .send(schedulePayload());

    const res = await request(app)
      .patch('/api/work-schedules/' + other.body.schedule.id)
      .set('Cookie', cookies)
      .send({ code: 'TAKEN' });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe(ErrorCode.SCHEDULE_CODE_DUPLICATED);
  });
});
