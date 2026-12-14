import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { hashPassword } from '../lib/password';
import { buildMonthlyReport } from '../modules/report/monthly.service';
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
const taipei = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00+08:00`);

async function loginAs(u: { id: string; email: string }) {
  await prisma.user.update({
    where: { id: u.id },
    data: { passwordHash: await hashPassword(PASSWORD) },
  });
  const res = await request(app)
    .post('/api/auth/login')
    .send({ email: u.email, password: PASSWORD });
  return cookieHeader(res.headers);
}

/**
 * 2026 年 3 月的固定資料集（週一至週五 22 個工作日，3/4 為假日 → 21 個）：
 *  3/2 正常 480 分、3/3 遲到 15 分、3/5 早退 60 分、3/6 缺卡、3/9 整日特休、
 *  3/10 加班 180 分轉補休、3/11 加班 120 分領加班費、其餘過去工作日缺勤。
 */
async function seedMarch() {
  const schedule = await createWorkSchedule(prisma, { isDefault: true });
  const dept = await createDepartment(prisma, { name: '技術部' });
  const admin = await createUser(prisma, { role: 'admin', workScheduleId: schedule.id });
  const manager = await createUser(prisma, { workScheduleId: schedule.id, name: '經理' });
  const user = await createUser(prisma, {
    workScheduleId: schedule.id,
    name: '小明',
    departmentId: dept.id,
    managerId: manager.id,
  });
  const annual = await prisma.leaveType.create({ data: { code: 'annual', isSystem: true } });
  await prisma.holiday.create({
    data: { date: new Date('2026-03-04T00:00:00Z'), name: '假日', type: 'holiday' },
  });

  await createAttendanceRecord(prisma, user.id, '2026-03-02', {
    clockInAt: taipei('2026-03-02', '09:00'),
    clockOutAt: taipei('2026-03-02', '18:00'),
    workMinutes: 480,
    status: 'normal',
  });
  await createAttendanceRecord(prisma, user.id, '2026-03-03', {
    clockInAt: taipei('2026-03-03', '09:15'),
    clockOutAt: taipei('2026-03-03', '18:00'),
    workMinutes: 465,
    status: 'late',
  });
  await createAttendanceRecord(prisma, user.id, '2026-03-05', {
    clockInAt: taipei('2026-03-05', '09:00'),
    clockOutAt: taipei('2026-03-05', '17:00'),
    workMinutes: 420,
    status: 'early_leave',
  });
  await createAttendanceRecord(prisma, user.id, '2026-03-06', {
    clockInAt: taipei('2026-03-06', '09:00'),
    status: 'missing_punch',
  });
  await prisma.leaveRequest.create({
    data: {
      userId: user.id,
      leaveTypeId: annual.id,
      startAt: taipei('2026-03-09', '09:00'),
      endAt: taipei('2026-03-09', '18:00'),
      totalMinutes: 480,
      reason: 'x',
      status: 'approved',
    },
  });
  await prisma.overtimeRequest.create({
    data: {
      userId: user.id,
      workDate: new Date('2026-03-10T00:00:00Z'),
      startAt: taipei('2026-03-10', '18:30'),
      endAt: taipei('2026-03-10', '21:30'),
      requestedMinutes: 180,
      approvedMinutes: 180,
      compensationType: 'comp_off',
      reason: 'x',
      status: 'approved',
    },
  });
  await prisma.overtimeRequest.create({
    data: {
      userId: user.id,
      workDate: new Date('2026-03-11T00:00:00Z'),
      startAt: taipei('2026-03-11', '18:30'),
      endAt: taipei('2026-03-11', '20:30'),
      requestedMinutes: 120,
      approvedMinutes: 120,
      compensationType: 'payment',
      reason: 'x',
      status: 'approved',
    },
  });
  return { schedule, dept, admin, manager, user, annual };
}

beforeEach(async () => {
  await resetDatabase(prisma);
});

afterAll(async () => {
  await closeTestPrisma();
});

describe('個人月度報表', () => {
  it('摘要數字與固定資料集一致', async () => {
    const { user } = await seedMarch();
    const report = await buildMonthlyReport(
      prisma,
      user.id,
      2026,
      3,
      new Date('2026-04-01T00:00:00Z'),
    );
    const s = report.summary;

    expect(s.expectedDays).toBe(21);
    expect(s.attendedDays).toBe(4);
    expect(s.workMinutes).toBe(1365);
    expect(s.lateCount).toBe(1);
    expect(s.lateMinutes).toBe(15);
    expect(s.earlyLeaveCount).toBe(1);
    expect(s.earlyLeaveMinutes).toBe(60);
    expect(s.missingPunchDays).toBe(1);
    // 21 工作日 − 4 有打卡 − 1 整日請假 = 16 缺勤
    expect(s.absentDays).toBe(16);
    expect(s.leaveMinutes).toBe(480);
    expect(s.leaveMinutesByType.annual).toBe(480);
    expect(s.overtimeMinutes).toBe(300);
    expect(s.overtimeCompOffMinutes).toBe(180);
    expect(s.overtimePaymentMinutes).toBe(120);
  });

  it('逐日明細：請假日標示為請假而非缺勤，假日標示非工作日', async () => {
    const { user } = await seedMarch();
    const report = await buildMonthlyReport(
      prisma,
      user.id,
      2026,
      3,
      new Date('2026-04-01T00:00:00Z'),
    );
    const d9 = report.days.find((d) => d.date === '2026-03-09')!;
    expect(d9.status).toBe('normal');
    expect(d9.leaveTypeCode).toBe('annual');
    expect(d9.leaveMinutes).toBe(480);
    const d4 = report.days.find((d) => d.date === '2026-03-04')!;
    expect(d4.isWorkingDay).toBe(false);
    expect(d4.holidayName).toBe('假日');
    const d12 = report.days.find((d) => d.date === '2026-03-12')!;
    expect(d12.status).toBe('absent');
    const d10 = report.days.find((d) => d.date === '2026-03-10')!;
    expect(d10.overtimeMinutes).toBe(180);
  });

  it('未來月份的實際出勤統計為 0，不推導缺勤', async () => {
    const { user } = await seedMarch();
    const report = await buildMonthlyReport(
      prisma,
      user.id,
      2026,
      3,
      new Date('2026-02-01T00:00:00Z'),
    );
    expect(report.summary.expectedDays).toBe(21);
    expect(report.summary.absentDays).toBe(0);
  });

  it('可透過 API 查詢，並套用可視範圍', async () => {
    const { user, manager, admin } = await seedMarch();
    const other = await createUser(prisma, { workScheduleId: user.workScheduleId });

    const mine = await request(app)
      .get('/api/reports/monthly')
      .query({ year: 2026, month: 3 })
      .set('Cookie', await loginAs(user));
    expect(mine.status).toBe(200);
    expect(mine.body.summary.userName).toBe('小明');

    await request(app)
      .get('/api/reports/monthly')
      .query({ year: 2026, month: 3, userId: user.id })
      .set('Cookie', await loginAs(manager))
      .expect(200);
    await request(app)
      .get('/api/reports/monthly')
      .query({ year: 2026, month: 3, userId: user.id })
      .set('Cookie', await loginAs(admin))
      .expect(200);
    const denied = await request(app)
      .get('/api/reports/monthly')
      .query({ year: 2026, month: 3, userId: user.id })
      .set('Cookie', await loginAs(other));
    expect(denied.status).toBe(403);
  });
});

describe('部門報表與異常清單', () => {
  it('主管僅取得管理鏈下層，管理者取得全部，可排序', async () => {
    const { user, manager, admin } = await seedMarch();

    const byManager = await request(app)
      .get('/api/reports/department')
      .query({ year: 2026, month: 3 })
      .set('Cookie', await loginAs(manager));
    expect(byManager.body.items.map((i: { userId: string }) => i.userId).sort()).toEqual(
      [manager.id, user.id].sort(),
    );

    const byAdmin = await request(app)
      .get('/api/reports/department')
      .query({ year: 2026, month: 3, sortBy: 'lateCount', sortOrder: 'desc' })
      .set('Cookie', await loginAs(admin));
    expect(byAdmin.body.items.length).toBe(3);
    expect(byAdmin.body.items[0].userName).toBe('小明');
  });

  it('異常清單可依類型篩選', async () => {
    const { user, manager } = await seedMarch();
    const res = await request(app)
      .get('/api/reports/anomalies')
      .query({ from: '2026-03-01', to: '2026-03-31', userId: user.id, types: ['missing_punch'] })
      .set('Cookie', await loginAs(manager));
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(1);
    expect(res.body.items[0].date).toBe('2026-03-06');
    expect(res.body.items[0].type).toBe('missing_punch');
  });

  it('假別額度總覽可篩選即將到期', async () => {
    const { user, admin, annual } = await seedMarch();
    const soon = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
    const later = new Date(Date.now() + 300 * 86_400_000).toISOString().slice(0, 10);
    await prisma.leaveBalance.create({
      data: {
        userId: user.id,
        leaveTypeId: annual.id,
        periodStart: new Date('2026-01-01T00:00:00Z'),
        periodEnd: new Date(soon + 'T00:00:00Z'),
        expiresAt: new Date(soon + 'T00:00:00Z'),
        grantedMinutes: 480,
        source: 'manual',
      },
    });
    await prisma.leaveBalance.create({
      data: {
        userId: user.id,
        leaveTypeId: annual.id,
        periodStart: new Date('2026-01-02T00:00:00Z'),
        periodEnd: new Date(later + 'T00:00:00Z'),
        expiresAt: new Date(later + 'T00:00:00Z'),
        grantedMinutes: 960,
        source: 'manual',
      },
    });

    const all = await request(app)
      .get('/api/reports/balances')
      .set('Cookie', await loginAs(admin));
    expect(all.body.items[0].availableMinutes).toBe(1440);

    const expiring = await request(app)
      .get('/api/reports/balances')
      .query({ expiringWithinDays: 60 })
      .set('Cookie', await loginAs(admin));
    expect(expiring.body.total).toBe(1);
    expect(expiring.body.items[0].expiringMinutes).toBe(480);
    expect(expiring.body.items[0].nextExpiryAt).toBe(soon);
  });
});

describe('CSV 匯出', () => {
  it('帶 BOM、依語系產生標題、時間以 Asia/Taipei 呈現', async () => {
    const { user } = await seedMarch();
    const cookies = await loginAs(user);

    const zh = await request(app)
      .get('/api/reports/monthly/export')
      .query({ year: 2026, month: 3 })
      .set('Cookie', cookies);
    expect(zh.status).toBe(200);
    expect(zh.headers['content-type']).toContain('text/csv');
    expect(zh.text.charCodeAt(0)).toBe(0xfeff);
    expect(zh.text).toContain('日期,工作日,上班時間');
    expect(zh.text).toContain('2026年03月02日 09:00');

    const en = await request(app)
      .get('/api/reports/monthly/export')
      .query({ year: 2026, month: 3, locale: 'en' })
      .set('Cookie', cookies);
    expect(en.text).toContain('Date,Working day,Clock in');
    expect(en.text).toContain('2026/03/02 09:00');

    const byHeader = await request(app)
      .get('/api/reports/monthly/export')
      .query({ year: 2026, month: 3 })
      .set('Accept-Language', 'en-US')
      .set('Cookie', cookies);
    expect(byHeader.text).toContain('Date,Working day');
  });

  it('日文：以參數或 Accept-Language 指定時，標題為日文、日期為西曆', async () => {
    const { user } = await seedMarch();
    const cookies = await loginAs(user);

    const ja = await request(app)
      .get('/api/reports/monthly/export')
      .query({ year: 2026, month: 3, locale: 'ja' })
      .set('Cookie', cookies);
    expect(ja.status).toBe(200);
    expect(ja.text).toContain('日付,勤務日,出勤時刻');
    expect(ja.text).toContain('2026年03月02日 09:00');

    // 未帶參數時依瀏覽器的首選語言；以首選項為準，不被後面的語言影響
    const byHeader = await request(app)
      .get('/api/reports/monthly/export')
      .query({ year: 2026, month: 3 })
      .set('Accept-Language', 'ja-JP,ja;q=0.9,en-US;q=0.8')
      .set('Cookie', cookies);
    expect(byHeader.text).toContain('日付,勤務日,出勤時刻');
  });

  it('不支援的 Accept-Language 匯出英文標題，與前端偵測規則一致', async () => {
    const { user } = await seedMarch();
    const cookies = await loginAs(user);

    const res = await request(app)
      .get('/api/reports/monthly/export')
      .query({ year: 2026, month: 3 })
      .set('Accept-Language', 'ko-KR')
      .set('Cookie', cookies);
    expect(res.text).toContain('Date,Working day');
  });

  it('匯出範圍與篩選一致：異常匯出只含指定類型', async () => {
    const { user, manager } = await seedMarch();
    const res = await request(app)
      .get('/api/reports/anomalies/export')
      .query({ from: '2026-03-01', to: '2026-03-31', userId: user.id, types: ['late'] })
      .set('Cookie', await loginAs(manager));
    const lines = res.text.trim().split('\r\n');
    expect(lines.length).toBe(2);
    expect(lines[1]).toContain('2026-03-03');
    expect(lines[1]).toContain('late');
  });

  it('超過筆數上限時拒絕', async () => {
    const { user, manager } = await seedMarch();
    const app2 = createTestApp({ EXPORT_MAX_ROWS: '5' });
    const cookies = await loginAs(manager);
    const res = await request(app2.app)
      .get('/api/reports/anomalies/export')
      .query({ from: '2026-03-01', to: '2026-03-31', userId: user.id })
      .set('Cookie', cookies);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('export_too_many_rows');
    expect(res.body.error.params.maxRows).toBe(5);
  });

  it('一般使用者不可匯出他人報表', async () => {
    const { user } = await seedMarch();
    const other = await createUser(prisma, { workScheduleId: user.workScheduleId });
    const res = await request(app)
      .get('/api/reports/monthly/export')
      .query({ year: 2026, month: 3, userId: user.id })
      .set('Cookie', await loginAs(other));
    expect(res.status).toBe(403);
  });
});

describe('報表即時性', () => {
  it('補登打卡後缺勤日數減少且工時增加；取消假單後請假時數減少', async () => {
    const { user, admin, annual } = await seedMarch();
    const now = new Date('2026-04-01T00:00:00Z');
    const before = (await buildMonthlyReport(prisma, user.id, 2026, 3, now)).summary;

    const { adjustAttendance } = await import('../modules/attendance/attendance.service');
    await adjustAttendance(prisma, admin.id, {
      userId: user.id,
      workDate: '2026-03-12',
      clockInAt: taipei('2026-03-12', '09:00'),
      clockOutAt: taipei('2026-03-12', '18:00'),
      reason: '忘記打卡',
    });

    const afterAdjust = (await buildMonthlyReport(prisma, user.id, 2026, 3, now)).summary;
    expect(afterAdjust.absentDays).toBe(before.absentDays - 1);
    expect(afterAdjust.workMinutes).toBe(before.workMinutes + 480);

    await prisma.leaveRequest.updateMany({
      where: { userId: user.id, leaveTypeId: annual.id },
      data: { status: 'cancelled' },
    });
    const afterCancel = (await buildMonthlyReport(prisma, user.id, 2026, 3, now)).summary;
    expect(afterCancel.leaveMinutes).toBe(0);
    expect(afterCancel.absentDays).toBe(afterAdjust.absentDays + 1);
  });
});
