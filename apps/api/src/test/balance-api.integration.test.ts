import { ErrorCode } from '@ams/shared';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { hashPassword } from '../lib/password';
import { cookieHeader, createTestApp } from './app-fixture';
import { closeTestPrisma, resetDatabase } from './db';
import { createUser, createWorkSchedule } from './factories';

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

async function setup() {
  const schedule = await createWorkSchedule(prisma, { isDefault: true });
  const admin = await createUser(prisma, { role: 'admin', workScheduleId: schedule.id });
  const user = await createUser(prisma, { workScheduleId: schedule.id });
  const annual = await prisma.leaveType.create({ data: { code: 'annual', isSystem: true } });
  return { schedule, admin, user, annual, adminCookies: await loginAs(admin) };
}

const adjust = (cookies: string, body: Record<string, unknown>) =>
  request(app).post('/api/balances/adjust').set('Cookie', cookies).send(body);

beforeEach(async () => {
  await resetDatabase(prisma);
});

afterAll(async () => {
  await closeTestPrisma();
});

describe('假別管理', () => {
  it('管理者可新增自訂假別', async () => {
    const { adminCookies } = await setup();
    const res = await request(app)
      .post('/api/leave-types')
      .set('Cookie', adminCookies)
      .send({ code: 'volunteer', customName: '志工假', deductsBalance: false });
    expect(res.status).toBe(201);
    expect(res.body.leaveType.isSystem).toBe(false);
    expect(res.body.leaveType.customName).toBe('志工假');
  });

  it('新增假別可設定最少時數與允許單位', async () => {
    const { adminCookies } = await setup();
    const res = await request(app)
      .post('/api/leave-types')
      .set('Cookie', adminCookies)
      .send({
        code: 'study',
        minimumUnitMinutes: 30,
        minimumLeaveMinutes: 60,
        allowedUnits: ['full_day', 'hourly'],
      });
    expect(res.status).toBe(201);
    expect(res.body.leaveType.minimumLeaveMinutes).toBe(60);
    expect(res.body.leaveType.allowedUnits).toEqual(['full_day', 'hourly']);
  });

  it('最少時數不是最小單位的倍數時被拒', async () => {
    const { adminCookies } = await setup();
    const res = await request(app)
      .post('/api/leave-types')
      .set('Cookie', adminCookies)
      .send({ code: 'study', minimumUnitMinutes: 30, minimumLeaveMinutes: 45 });
    expect(res.status).toBe(400);
    expect(
      res.body.error.fields.some((f: { field: string }) => f.field === 'minimumLeaveMinutes'),
    ).toBe(true);
  });

  it('修改後的組合不是倍數時被拒', async () => {
    const { adminCookies, annual } = await setup();
    await request(app)
      .patch('/api/leave-types/' + annual.id)
      .set('Cookie', adminCookies)
      .send({ minimumUnitMinutes: 30, minimumLeaveMinutes: 60 })
      .expect(200);

    // 只調整單位，與現有下限 60 不再整除
    const res = await request(app)
      .patch('/api/leave-types/' + annual.id)
      .set('Cookie', adminCookies)
      .send({ minimumUnitMinutes: 240 });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('minimum_leave_not_multiple_of_unit');
  });

  it('允許的請假單位不可為空', async () => {
    const { adminCookies, annual } = await setup();
    const res = await request(app)
      .patch('/api/leave-types/' + annual.id)
      .set('Cookie', adminCookies)
      .send({ allowedUnits: [] });
    expect(res.status).toBe(400);
  });

  it('假別代碼不可變更', async () => {
    const { adminCookies, annual } = await setup();
    const res = await request(app)
      .patch('/api/leave-types/' + annual.id)
      .set('Cookie', adminCookies)
      .send({ code: 'renamed', minimumUnitMinutes: 30 });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ErrorCode.LEAVE_TYPE_CODE_IMMUTABLE);
  });

  it('已被使用的假別不可刪除，只能停用', async () => {
    const { adminCookies, user } = await setup();
    const custom = await prisma.leaveType.create({ data: { code: 'custom_x' } });
    await prisma.leaveRequest.create({
      data: {
        userId: user.id,
        leaveTypeId: custom.id,
        startAt: new Date('2026-03-02T01:00:00Z'),
        endAt: new Date('2026-03-02T09:00:00Z'),
        totalMinutes: 480,
        reason: 'x',
        status: 'approved',
      },
    });

    const del = await request(app)
      .delete('/api/leave-types/' + custom.id)
      .set('Cookie', adminCookies);
    expect(del.status).toBe(409);
    expect(del.body.error.code).toBe(ErrorCode.LEAVE_TYPE_IN_USE);

    const off = await request(app)
      .patch('/api/leave-types/' + custom.id)
      .set('Cookie', adminCookies)
      .send({ isActive: false });
    expect(off.status).toBe(200);
    expect(off.body.leaveType.isActive).toBe(false);
  });

  it('未被使用的自訂假別可刪除；內建假別不可刪除', async () => {
    const { adminCookies, annual } = await setup();
    const custom = await prisma.leaveType.create({ data: { code: 'custom_y' } });

    await request(app)
      .delete('/api/leave-types/' + custom.id)
      .set('Cookie', adminCookies)
      .expect(204);
    const sys = await request(app)
      .delete('/api/leave-types/' + annual.id)
      .set('Cookie', adminCookies);
    expect(sys.body.error.code).toBe(ErrorCode.LEAVE_TYPE_IN_USE);
  });
});

describe('額度手動調整', () => {
  it('加給額度後可用時數增加並留下稽核與分類帳', async () => {
    const { adminCookies, admin, user, annual } = await setup();

    const res = await adjust(adminCookies, {
      userId: user.id,
      leaveTypeId: annual.id,
      deltaMinutes: 480,
      reason: '年度調整',
    });

    expect(res.status).toBe(200);
    expect(res.body.summary[0].availableMinutes).toBe(480);

    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'balance_adjusted' } });
    expect(audit.actorId).toBe(admin.id);
    expect(audit.reason).toBe('年度調整');
    const ledger = await prisma.leaveBalanceTransaction.findFirstOrThrow();
    expect(ledger.type).toBe('adjustment');
    expect(ledger.operatorId).toBe(admin.id);
  });

  it('扣減超過可用時數被拒', async () => {
    const { adminCookies, user, annual } = await setup();
    await adjust(adminCookies, {
      userId: user.id,
      leaveTypeId: annual.id,
      deltaMinutes: 480,
      reason: '先加',
    });

    const res = await adjust(adminCookies, {
      userId: user.id,
      leaveTypeId: annual.id,
      deltaMinutes: -600,
      reason: '扣太多',
    });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ErrorCode.BALANCE_ADJUSTMENT_EXCEEDS_AVAILABLE);
  });

  it('未填原因被拒', async () => {
    const { adminCookies, user, annual } = await setup();
    const res = await adjust(adminCookies, {
      userId: user.id,
      leaveTypeId: annual.id,
      deltaMinutes: 480,
    });
    expect(res.status).toBe(400);
    expect(res.body.error.fields.some((f: { field: string }) => f.field === 'reason')).toBe(true);
  });

  it('一般使用者不可調整額度', async () => {
    const { user, annual } = await setup();
    const cookies = await loginAs(user);
    const res = await adjust(cookies, {
      userId: user.id,
      leaveTypeId: annual.id,
      deltaMinutes: 480,
      reason: '自己加',
    });
    expect(res.status).toBe(403);
  });
});

describe('額度查詢', () => {
  it('異動歷程依時間排序並顯示操作者', async () => {
    const { adminCookies, admin, user, annual } = await setup();
    await adjust(adminCookies, {
      userId: user.id,
      leaveTypeId: annual.id,
      deltaMinutes: 480,
      reason: '第一筆',
    });
    const second = await adjust(adminCookies, {
      userId: user.id,
      leaveTypeId: annual.id,
      deltaMinutes: -60,
      reason: '第二筆',
    });
    expect(second.status).toBe(200);
    const cookies = await loginAs(user);
    const res = await request(app).get('/api/balances/transactions').set('Cookie', cookies);

    expect(res.status).toBe(200);
    expect(res.body.total).toBe(2);
    expect(res.body.items[0].reason).toBe('第二筆');
    expect(res.body.items[0].deltaMinutes).toBe(-60);
    expect(res.body.items[0].operatorName).toBe(admin.name);
    expect(res.body.items[1].reason).toBe('第一筆');
  });

  it('額度明細含各筆額度的到期日與來源', async () => {
    const { adminCookies, user, annual } = await setup();
    await adjust(adminCookies, {
      userId: user.id,
      leaveTypeId: annual.id,
      deltaMinutes: 480,
      reason: 'x',
      expiresAt: '2026-12-31',
    });

    const res = await request(app)
      .get('/api/balances/users/' + user.id)
      .set('Cookie', adminCookies);
    expect(res.status).toBe(200);
    expect(res.body.balances).toHaveLength(1);
    expect(res.body.balances[0].expiresAt).toBe('2026-12-31');
    expect(res.body.balances[0].source).toBe('manual');
    expect(res.body.summary[0].leaveTypeCode).toBe('annual');
  });

  it('無關使用者不可查看他人額度', async () => {
    const { user, schedule } = await setup();
    const other = await createUser(prisma, { workScheduleId: schedule.id });
    const cookies = await loginAs(other);
    const res = await request(app)
      .get('/api/balances/users/' + user.id)
      .set('Cookie', cookies);
    expect(res.status).toBe(403);
  });

  it('管理者可手動觸發額度維護作業', async () => {
    const { adminCookies } = await setup();
    await prisma.systemSettings.create({ data: { id: 'singleton' } });
    const res = await request(app)
      .post('/api/balances/maintenance/run')
      .set('Cookie', adminCookies);
    expect(res.status).toBe(200);
    expect(res.body.ran).toBe(true);
    expect(typeof res.body.granted).toBe('number');
  });
});
