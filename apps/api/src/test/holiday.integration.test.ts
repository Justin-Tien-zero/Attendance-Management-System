import { ErrorCode } from '@ams/shared';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { hashPassword } from '../lib/password';
import { getWorkingDays } from '../modules/calendar/calendar.service';
import { cookieHeader, createTestApp } from './app-fixture';
import { closeTestPrisma, resetDatabase } from './db';
import { createUser, createWorkSchedule } from './factories';

const { app, prisma } = createTestApp();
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

async function addHoliday(date: string, name: string, type = 'holiday') {
  return prisma.holiday.create({ data: { date: new Date(date + 'T00:00:00Z'), name, type } });
}

beforeEach(async () => {
  await resetDatabase(prisma);
});

afterAll(async () => {
  await closeTestPrisma();
});

describe('行事曆管理', () => {
  it('管理者可新增假日', async () => {
    const { cookies } = await adminSession();

    const res = await request(app)
      .post('/api/holidays')
      .set('Cookie', cookies)
      .send({ date: '2026-01-01', name: '元旦', type: 'holiday' });

    expect(res.status).toBe(201);
    expect(res.body.holiday.date).toBe('2026-01-01');
    expect(res.body.holiday.type).toBe('holiday');
  });

  it('重複設定同一日期被拒', async () => {
    const { cookies } = await adminSession();
    await addHoliday('2026-01-01', '元旦');

    const res = await request(app)
      .post('/api/holidays')
      .set('Cookie', cookies)
      .send({ date: '2026-01-01', name: '重複', type: 'makeup_workday' });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe(ErrorCode.HOLIDAY_DATE_DUPLICATE);
    expect(res.body.error.params.date).toBe('2026-01-01');
  });

  it('可依日期區間查詢', async () => {
    const { cookies } = await adminSession();
    await addHoliday('2026-01-01', '元旦');
    await addHoliday('2026-02-28', '和平紀念日');
    await addHoliday('2026-10-10', '國慶日');

    const res = await request(app)
      .get('/api/holidays')
      .query({ from: '2026-01-01', to: '2026-06-30' })
      .set('Cookie', cookies);

    expect(res.status).toBe(200);
    expect(res.body.items.map((h: { date: string }) => h.date)).toEqual([
      '2026-01-01',
      '2026-02-28',
    ]);
  });

  it('可修改與刪除', async () => {
    const { cookies } = await adminSession();
    const holiday = await addHoliday('2026-01-01', '元旦');

    await request(app)
      .patch('/api/holidays/' + holiday.id)
      .set('Cookie', cookies)
      .send({ name: '元旦（修改）' })
      .expect(200);

    await request(app)
      .delete('/api/holidays/' + holiday.id)
      .set('Cookie', cookies)
      .expect(204);
    expect(await prisma.holiday.count()).toBe(0);
  });

  it('一般使用者可讀取但不可新增', async () => {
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

    await request(app)
      .get('/api/holidays')
      .query({ from: '2026-01-01', to: '2026-12-31' })
      .set('Cookie', cookies)
      .expect(200);

    const res = await request(app)
      .post('/api/holidays')
      .set('Cookie', cookies)
      .send({ date: '2026-01-01', name: '元旦', type: 'holiday' });
    expect(res.status).toBe(403);
  });
});

describe('年度假日批次匯入', () => {
  it('回報成功與略過筆數，含重複日期時不中斷', async () => {
    const { cookies } = await adminSession();
    await addHoliday('2026-01-01', '既有元旦');

    const res = await request(app)
      .post('/api/holidays/import')
      .set('Cookie', cookies)
      .send({
        items: [
          { date: '2026-01-01', name: '元旦', type: 'holiday' },
          { date: '2026-02-28', name: '和平紀念日', type: 'holiday' },
          { date: '2026-04-04', name: '兒童節', type: 'holiday' },
          { date: '2026-02-28', name: '重複的和平紀念日', type: 'holiday' },
        ],
      });

    expect(res.status).toBe(200);
    expect(res.body.created).toBe(2);
    expect(res.body.skipped).toBe(2);
    expect(res.body.skippedDates.sort()).toEqual(['2026-01-01', '2026-02-28']);
    expect(await prisma.holiday.count()).toBe(3);
  });
});

describe('工作日集合查詢', () => {
  it('含國定假日的一週回傳正確的工作日清單', async () => {
    const { schedule } = await adminSession();
    const user = await createUser(prisma, { workScheduleId: schedule.id });
    // 2026-03-02（週一）至 03-08（週日），並將週三設為假日
    await addHoliday('2026-03-04', '測試假日');

    const days = await getWorkingDays(prisma, user.id, '2026-03-02', '2026-03-08');

    expect(days).toHaveLength(7);
    expect(days.filter((d) => d.isWorkingDay).map((d) => d.date)).toEqual([
      '2026-03-02',
      '2026-03-03',
      '2026-03-05',
      '2026-03-06',
    ]);
    expect(days.find((d) => d.date === '2026-03-04')?.reason).toBe('holiday');
    expect(days.find((d) => d.date === '2026-03-07')?.reason).toBe('schedule');
  });

  it('補班日讓週六成為工作日', async () => {
    const { schedule } = await adminSession();
    const user = await createUser(prisma, { workScheduleId: schedule.id });
    await addHoliday('2026-03-07', '補行上班', 'makeup_workday');

    const days = await getWorkingDays(prisma, user.id, '2026-03-07', '2026-03-07');
    expect(days[0]?.isWorkingDay).toBe(true);
    expect(days[0]?.expectedWorkMinutes).toBe(480);
  });

  it('可透過 API 查詢自己的工作日資訊', async () => {
    const { cookies } = await adminSession();

    const res = await request(app)
      .get('/api/holidays/working-days')
      .query({ from: '2026-03-02', to: '2026-03-08' })
      .set('Cookie', cookies);

    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(7);
    expect(res.body.items.filter((d: { isWorkingDay: boolean }) => d.isWorkingDay)).toHaveLength(5);
  });
});
