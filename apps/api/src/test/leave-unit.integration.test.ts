import { ErrorCode, LeaveUnit } from '@ams/shared';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from './app-fixture';
import { closeTestPrisma, resetDatabase } from './db';
import { buildLeaveOrg } from './leave-fixture';

const t = createTestApp();
const { app, prisma } = t;
const MON = '2027-03-01';
const FRI = '2027-03-05';

const leave = (cookies: string, body: Record<string, unknown>) =>
  request(app).post('/api/leaves').set('Cookie', cookies).send(body);

const preview = (cookies: string, body: Record<string, unknown>) =>
  request(app).post('/api/leaves/preview').set('Cookie', cookies).send(body);

/** 把組織的班表改為 08:00-16:40、休息 12:00-12:40（上下半天各 4 小時）。 */
async function useGShift(userId: string) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  await prisma.workSchedule.update({
    where: { id: user.workScheduleId },
    data: {
      startMinute: 8 * 60,
      endMinute: 16 * 60 + 40,
      breakStartMinute: 12 * 60,
      breakEndMinute: 12 * 60 + 40,
    },
  });
}

/** 把休息移到偏離中央的位置，讓上下半天時數不相等。 */
async function useOffCenterBreak(userId: string) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  await prisma.workSchedule.update({
    where: { id: user.workScheduleId },
    data: { breakStartMinute: 11 * 60 + 30, breakEndMinute: 12 * 60 + 10 },
  });
}

const taipeiTime = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-GB', { timeZone: 'Asia/Taipei', hour12: false }).slice(0, 5);

beforeEach(async () => {
  await resetDatabase(prisma);
});

afterAll(async () => {
  await closeTestPrisma();
});

describe('依請假單位推導起訖時間', () => {
  it('整天取班次的上下班時刻', async () => {
    const org = await buildLeaveOrg(t);
    await useGShift(org.staff.id);
    const cookies = await org.login(org.staff);

    const res = await leave(cookies, {
      leaveTypeId: org.annual.id,
      unit: LeaveUnit.FULL_DAY,
      startDate: MON,
      reason: '整天',
    });
    expect(res.status).toBe(201);
    expect(taipeiTime(res.body.request.startAt)).toBe('08:00');
    expect(taipeiTime(res.body.request.endAt)).toBe('16:40');
    expect(res.body.request.totalMinutes).toBe(480);
    expect(res.body.request.unit).toBe(LeaveUnit.FULL_DAY);
  });

  it('上半天為上班時刻至休息開始', async () => {
    const org = await buildLeaveOrg(t);
    await useGShift(org.staff.id);
    const cookies = await org.login(org.staff);

    const res = await leave(cookies, {
      leaveTypeId: org.annual.id,
      unit: LeaveUnit.HALF_DAY_AM,
      startDate: MON,
      reason: '上半天',
    });
    expect(res.status).toBe(201);
    expect(taipeiTime(res.body.request.startAt)).toBe('08:00');
    expect(taipeiTime(res.body.request.endAt)).toBe('12:00');
    expect(res.body.request.totalMinutes).toBe(240);
  });

  it('下半天為休息結束至下班時刻', async () => {
    const org = await buildLeaveOrg(t);
    await useGShift(org.staff.id);
    const cookies = await org.login(org.staff);

    const res = await leave(cookies, {
      leaveTypeId: org.annual.id,
      unit: LeaveUnit.HALF_DAY_PM,
      startDate: MON,
      reason: '下半天',
    });
    expect(res.status).toBe(201);
    expect(taipeiTime(res.body.request.startAt)).toBe('12:40');
    expect(taipeiTime(res.body.request.endAt)).toBe('16:40');
    expect(res.body.request.totalMinutes).toBe(240);
  });

  it('休息不在正中央時上下半天時數不相等', async () => {
    const org = await buildLeaveOrg(t);
    await useOffCenterBreak(org.staff.id);
    const cookies = await org.login(org.staff);

    const am = await preview(cookies, {
      leaveTypeId: org.annual.id,
      unit: LeaveUnit.HALF_DAY_AM,
      startDate: MON,
    });
    expect(am.status).toBe(200);
    expect(am.body.totalMinutes).toBe(150);
    expect(taipeiTime(am.body.endAt)).toBe('11:30');

    const pm = await preview(cookies, {
      leaveTypeId: org.annual.id,
      unit: LeaveUnit.HALF_DAY_PM,
      startDate: MON,
    });
    expect(pm.body.totalMinutes).toBe(350);
    expect(taipeiTime(pm.body.startAt)).toBe('12:10');
  });

  it('整天可跨多日，非工作日不計入', async () => {
    const org = await buildLeaveOrg(t);
    const cookies = await org.login(org.staff);

    const res = await leave(cookies, {
      leaveTypeId: org.annual.id,
      unit: LeaveUnit.FULL_DAY,
      startDate: MON,
      endDate: FRI,
      reason: '一週',
      deputyId: org.colleague.id,
    });
    expect(res.status).toBe(201);
    expect(res.body.request.totalMinutes).toBe(2400);
  });

  it('小時假採用使用者輸入的時刻並扣除休息', async () => {
    const org = await buildLeaveOrg(t);
    await useGShift(org.staff.id);
    // 最小單位設為 20 分，讓 80 分的結果合法（粒度不限於 30 或 60 分）
    await prisma.leaveType.update({
      where: { id: org.annual.id },
      data: { minimumUnitMinutes: 20, minimumLeaveMinutes: 20 },
    });
    const cookies = await org.login(org.staff);

    const res = await leave(cookies, {
      leaveTypeId: org.annual.id,
      unit: LeaveUnit.HOURLY,
      startDate: MON,
      startTime: '11:00',
      endTime: '13:00',
      reason: '跨越休息',
    });
    expect(res.status).toBe(201);
    // 11:00-13:00 共 120 分，扣除 12:00-12:40 的休息後為 80 分
    expect(res.body.request.totalMinutes).toBe(80);
  });
});

describe('請假單位的限制', () => {
  it('假別不允許的單位被拒', async () => {
    const org = await buildLeaveOrg(t);
    await prisma.leaveType.update({
      where: { id: org.annual.id },
      data: { allowedUnits: [LeaveUnit.FULL_DAY] },
    });
    const cookies = await org.login(org.staff);

    const res = await leave(cookies, {
      leaveTypeId: org.annual.id,
      unit: LeaveUnit.HALF_DAY_AM,
      startDate: MON,
      reason: '半天',
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ErrorCode.LEAVE_UNIT_NOT_ALLOWED);
    expect(res.body.error.params.allowedUnits).toEqual([LeaveUnit.FULL_DAY]);
  });

  it('半天指定多日在驗證層即被拒', async () => {
    const org = await buildLeaveOrg(t);
    const cookies = await org.login(org.staff);

    const res = await leave(cookies, {
      leaveTypeId: org.annual.id,
      unit: LeaveUnit.HALF_DAY_AM,
      startDate: MON,
      endDate: FRI,
      reason: '半天跨日',
    });
    expect(res.status).toBe(400);
    expect(res.body.error.fields.some((f: { field: string }) => f.field === 'endDate')).toBe(true);
  });

  it('非小時假不得傳入時刻', async () => {
    const org = await buildLeaveOrg(t);
    const cookies = await org.login(org.staff);

    const res = await leave(cookies, {
      leaveTypeId: org.annual.id,
      unit: LeaveUnit.FULL_DAY,
      startDate: MON,
      startTime: '09:00',
      endTime: '18:00',
      reason: '整天帶時刻',
    });
    expect(res.status).toBe(400);
  });
});

describe('最少時數與最小單位', () => {
  it('低於最少請假時數被拒', async () => {
    const org = await buildLeaveOrg(t);
    await prisma.leaveType.update({
      where: { id: org.annual.id },
      data: { minimumLeaveMinutes: 120, minimumUnitMinutes: 60 },
    });
    const cookies = await org.login(org.staff);

    const res = await leave(cookies, {
      leaveTypeId: org.annual.id,
      unit: LeaveUnit.HOURLY,
      startDate: MON,
      startTime: '09:00',
      endTime: '10:00',
      reason: '一小時',
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ErrorCode.BELOW_MINIMUM_LEAVE_MINUTES);
    expect(res.body.error.params.minimumLeaveMinutes).toBe(120);
  });

  it('小時假不符最小單位被拒', async () => {
    const org = await buildLeaveOrg(t);
    await prisma.leaveType.update({
      where: { id: org.annual.id },
      data: { minimumLeaveMinutes: 60, minimumUnitMinutes: 60 },
    });
    const cookies = await org.login(org.staff);

    const res = await leave(cookies, {
      leaveTypeId: org.annual.id,
      unit: LeaveUnit.HOURLY,
      startDate: MON,
      startTime: '09:00',
      endTime: '10:30',
      reason: '一個半小時',
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ErrorCode.BELOW_MINIMUM_UNIT);
  });

  it('半天時數不是最小單位的倍數仍可送出', async () => {
    const org = await buildLeaveOrg(t);
    await useOffCenterBreak(org.staff.id);
    await prisma.leaveType.update({
      where: { id: org.annual.id },
      data: { minimumLeaveMinutes: 60, minimumUnitMinutes: 60 },
    });
    const cookies = await org.login(org.staff);

    // 上半天為 150 分，不是 60 的倍數
    const res = await leave(cookies, {
      leaveTypeId: org.annual.id,
      unit: LeaveUnit.HALF_DAY_AM,
      startDate: MON,
      reason: '上半天',
    });
    expect(res.status).toBe(201);
    expect(res.body.request.totalMinutes).toBe(150);
  });

  it('半天仍受最少時數下限約束', async () => {
    const org = await buildLeaveOrg(t);
    await prisma.leaveType.update({
      where: { id: org.annual.id },
      data: { minimumLeaveMinutes: 480, minimumUnitMinutes: 60 },
    });
    const cookies = await org.login(org.staff);

    const res = await leave(cookies, {
      leaveTypeId: org.annual.id,
      unit: LeaveUnit.HALF_DAY_AM,
      startDate: MON,
      reason: '半天',
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ErrorCode.BELOW_MINIMUM_LEAVE_MINUTES);
  });
});

describe('管理者代為建立', () => {
  it('代建的半天與本人申請的時數一致', async () => {
    const org = await buildLeaveOrg(t);
    await useGShift(org.staff.id);
    const adminCookies = await org.login(org.admin);

    const res = await request(app).post('/api/leaves/for-user').set('Cookie', adminCookies).send({
      userId: org.staff.id,
      leaveTypeId: org.annual.id,
      unit: LeaveUnit.HALF_DAY_PM,
      startDate: MON,
      reason: '代為建立',
      adminReason: '員工無法自行操作',
    });
    expect(res.status).toBe(201);
    expect(res.body.request.totalMinutes).toBe(240);
    expect(taipeiTime(res.body.request.startAt)).toBe('12:40');
    expect(res.body.request.unit).toBe(LeaveUnit.HALF_DAY_PM);
  });
});

describe('查詢帶出請假單位', () => {
  it('建立後可由詳情取回原選單位', async () => {
    const org = await buildLeaveOrg(t);
    const cookies = await org.login(org.staff);

    const created = await leave(cookies, {
      leaveTypeId: org.annual.id,
      unit: LeaveUnit.HALF_DAY_AM,
      startDate: MON,
      reason: '半天',
    }).expect(201);

    const detail = await request(app)
      .get('/api/leaves/' + created.body.request.id)
      .set('Cookie', cookies)
      .expect(200);
    expect(detail.body.request.unit).toBe(LeaveUnit.HALF_DAY_AM);

    const list = await request(app).get('/api/leaves').set('Cookie', cookies).expect(200);
    expect(list.body.items[0].unit).toBe(LeaveUnit.HALF_DAY_AM);
  });
});
