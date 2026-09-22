import { ErrorCode } from '@ams/shared';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from './app-fixture';
import { closeTestPrisma, resetDatabase } from './db';
import { buildLeaveOrg } from './leave-fixture';

const t = createTestApp();
const { app, prisma } = t;
const MON = '2027-03-01';
const TUE = '2027-03-02';

const leave = (cookies: string, body: Record<string, unknown>) =>
  request(app).post('/api/leaves').set('Cookie', cookies).send(body);

const day = (leaveTypeId: string, date: string, extra: Record<string, unknown> = {}) => ({
  leaveTypeId,
  unit: 'full_day',
  startDate: date,
  reason: '請假',
  ...extra,
});

beforeEach(async () => {
  await resetDatabase(prisma);
});

afterAll(async () => {
  await closeTestPrisma();
});

describe('額度檢核', () => {
  it('可用時數不足被拒', async () => {
    const org = await buildLeaveOrg(t);
    const cookies = await org.login(org.staff);
    // staff 有 2400 分（5 天），申請 6 天
    const res = await leave(cookies, {
      leaveTypeId: org.annual.id,
      unit: 'full_day',
      startDate: '2027-03-01',
      endDate: '2027-03-08',
      reason: '長假',
      deputyId: org.colleague.id,
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ErrorCode.INSUFFICIENT_BALANCE);
    expect(res.body.error.params.availableMinutes).toBe(2400);
    expect(res.body.error.params.requestedMinutes).toBe(2880);
  });

  it('待簽核中的假單佔用額度', async () => {
    const org = await buildLeaveOrg(t);
    const cookies = await org.login(org.staff);
    // 先送 4 天（1920 分，需代理人），再送 2 天（960）：合計超過 2400
    await leave(cookies, {
      leaveTypeId: org.annual.id,
      unit: 'full_day',
      startDate: '2027-03-01',
      endDate: '2027-03-04',
      reason: '第一張',
      deputyId: org.colleague.id,
    }).expect(201);

    const res = await leave(cookies, {
      leaveTypeId: org.annual.id,
      unit: 'full_day',
      startDate: '2027-03-08',
      endDate: '2027-03-09',
      reason: '第二張',
      deputyId: org.colleague.id,
    });
    expect(res.body.error.code).toBe(ErrorCode.INSUFFICIENT_BALANCE);
    expect(res.body.error.params.availableMinutes).toBe(480);
  });

  it('送單時不扣抵額度，只做檢核', async () => {
    const org = await buildLeaveOrg(t);
    const cookies = await org.login(org.staff);
    await leave(cookies, day(org.annual.id, MON)).expect(201);

    const balance = await prisma.leaveBalance.findFirstOrThrow({ where: { userId: org.staff.id } });
    expect(balance.usedMinutes).toBe(0);
  });

  it('不扣抵額度的假別不做檢核', async () => {
    const org = await buildLeaveOrg(t);
    const cookies = await org.login(org.colleague);
    // colleague 沒有任何額度，但事假不扣額度
    const personal = await prisma.leaveType.create({
      data: { code: 'personal', deductsBalance: false },
    });
    const res = await leave(cookies, day(personal.id, MON));
    expect(res.status).toBe(201);
  });

  it('試算端點回傳時數、可用額度與是否足夠', async () => {
    const org = await buildLeaveOrg(t);
    const cookies = await org.login(org.staff);
    const res = await request(app).post('/api/leaves/preview').set('Cookie', cookies).send({
      leaveTypeId: org.annual.id,
      unit: 'full_day',
      startDate: MON,
      endDate: TUE,
    });
    expect(res.status).toBe(200);
    expect(res.body.totalMinutes).toBe(960);
    expect(res.body.availableMinutes).toBe(2400);
    expect(res.body.sufficient).toBe(true);
    expect(res.body.breakdown).toHaveLength(2);
  });
});

describe('時段重疊', () => {
  it('與待簽核假單重疊被拒並指出衝突單據', async () => {
    const org = await buildLeaveOrg(t);
    const cookies = await org.login(org.staff);
    const first = await leave(cookies, day(org.annual.id, MON)).expect(201);

    const res = await leave(cookies, {
      leaveTypeId: org.annual.id,
      // 週一下午的小時假，與既有的整天假單重疊
      unit: 'hourly',
      startDate: MON,
      startTime: '13:00',
      endTime: '17:00',
      reason: '重疊',
    });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe(ErrorCode.LEAVE_PERIOD_OVERLAP);
    expect(res.body.error.params.conflictingRequestId).toBe(first.body.request.id);
  });

  it('與已駁回假單重疊可送出', async () => {
    const org = await buildLeaveOrg(t);
    const cookies = await org.login(org.staff);
    const first = await leave(cookies, day(org.annual.id, MON)).expect(201);
    await prisma.leaveRequest.update({
      where: { id: first.body.request.id },
      data: { status: 'rejected' },
    });

    const res = await leave(cookies, day(org.annual.id, MON));
    expect(res.status).toBe(201);
  });

  it('與已取消假單重疊可送出', async () => {
    const org = await buildLeaveOrg(t);
    const cookies = await org.login(org.staff);
    const first = await leave(cookies, day(org.annual.id, MON)).expect(201);
    await request(app)
      .post('/api/leaves/' + first.body.request.id + '/cancel')
      .set('Cookie', cookies)
      .send({})
      .expect(200);

    await leave(cookies, day(org.annual.id, MON)).expect(201);
  });
});

describe('代理人指定', () => {
  it('超過門檻未指定代理人被拒', async () => {
    const org = await buildLeaveOrg(t);
    const cookies = await org.login(org.staff);
    const res = await leave(cookies, {
      leaveTypeId: org.annual.id,
      unit: 'full_day',
      startDate: MON,
      endDate: TUE,
      reason: '兩天',
    });
    expect(res.body.error.code).toBe(ErrorCode.DEPUTY_REQUIRED);
    expect(res.body.error.params.thresholdMinutes).toBe(480);
  });

  it('未超過門檻可不指定代理人', async () => {
    const org = await buildLeaveOrg(t);
    const cookies = await org.login(org.staff);
    await leave(cookies, day(org.annual.id, MON)).expect(201);
  });

  it('代理人為自己被拒', async () => {
    const org = await buildLeaveOrg(t);
    const cookies = await org.login(org.staff);
    const res = await leave(cookies, day(org.annual.id, MON, { deputyId: org.staff.id }));
    expect(res.body.error.code).toBe(ErrorCode.DEPUTY_CANNOT_BE_SELF);
  });

  it('代理人已停用被拒', async () => {
    const org = await buildLeaveOrg(t);
    await prisma.user.update({ where: { id: org.colleague.id }, data: { status: 'suspended' } });
    const cookies = await org.login(org.staff);
    const res = await leave(cookies, day(org.annual.id, MON, { deputyId: org.colleague.id }));
    expect(res.body.error.code).toBe(ErrorCode.DEPUTY_MUST_BE_ACTIVE);
  });

  it('指定合法代理人後狀態為待確認', async () => {
    const org = await buildLeaveOrg(t);
    const cookies = await org.login(org.staff);
    const res = await leave(cookies, day(org.annual.id, MON, { deputyId: org.colleague.id }));
    expect(res.status).toBe(201);
    expect(res.body.request.deputyStatus).toBe('pending');
    expect(res.body.request.deputyName).toBe('同事');
  });
});
