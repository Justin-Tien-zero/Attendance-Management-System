import { ErrorCode } from '@ams/shared';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from './app-fixture';
import { closeTestPrisma, resetDatabase } from './db';
import { buildLeaveOrg, taipei } from './leave-fixture';

const t = createTestApp();
const { app, prisma } = t;

/** 以今天為基準取得近期的工作日（週一至週五）與週六。 */
function upcoming(): { weekday: string; saturday: string } {
  const d = new Date();
  let weekday = '';
  let saturday = '';
  for (let i = 1; i <= 10 && (!weekday || !saturday); i++) {
    const day = new Date(d.getTime() + i * 86_400_000);
    const iso = day.toISOString().slice(0, 10);
    const dow = new Date(iso + 'T00:00:00Z').getUTCDay();
    if (!weekday && dow >= 1 && dow <= 5) weekday = iso;
    if (!saturday && dow === 6) saturday = iso;
  }
  return { weekday, saturday };
}

const ot = (cookies: string, body: Record<string, unknown>) =>
  request(app).post('/api/overtimes').set('Cookie', cookies).send(body);

const evening = (date: string, extra: Record<string, unknown> = {}) => ({
  startAt: taipei(date, '18:30').toISOString(),
  endAt: taipei(date, '21:30').toISOString(),
  reason: '趕專案',
  compensationType: 'comp_off',
  ...extra,
});

beforeEach(async () => {
  await resetDatabase(prisma);
});

afterAll(async () => {
  await closeTestPrisma();
});

describe('建立加班單', () => {
  it('合法加班單建立成功並展開簽核關卡', async () => {
    const org = await buildLeaveOrg(t);
    const cookies = await org.login(org.staff);
    const { weekday } = upcoming();

    const res = await ot(cookies, evening(weekday));
    expect(res.status).toBe(201);
    expect(res.body.request.requestedMinutes).toBe(180);
    expect(res.body.request.status).toBe('pending');
    expect(res.body.request.workDate).toBe(weekday);

    const steps = await prisma.approvalStep.findMany({ where: { requestId: res.body.request.id } });
    expect(steps).toHaveLength(1);
    expect(steps[0]?.approverId).toBe(org.manager.id);
  });

  it('未指定補償方式被拒', async () => {
    const org = await buildLeaveOrg(t);
    const cookies = await org.login(org.staff);
    const res = await ot(cookies, { ...evening(upcoming().weekday), compensationType: undefined });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ErrorCode.VALIDATION_FAILED);
    expect(
      res.body.error.fields.some((f: { field: string }) => f.field === 'compensationType'),
    ).toBe(true);
  });

  it('起訖顛倒被拒', async () => {
    const org = await buildLeaveOrg(t);
    const cookies = await org.login(org.staff);
    const { weekday } = upcoming();
    const res = await ot(cookies, {
      startAt: taipei(weekday, '21:00').toISOString(),
      endAt: taipei(weekday, '18:00').toISOString(),
      reason: 'x',
      compensationType: 'payment',
    });
    expect(res.body.error.code).toBe(ErrorCode.VALIDATION_FAILED);
  });

  it('超過允許的未來天數被拒', async () => {
    const org = await buildLeaveOrg(t);
    const cookies = await org.login(org.staff);
    const far = new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10);
    const res = await ot(cookies, evening(far));
    expect(res.body.error.code).toBe(ErrorCode.OVERTIME_DATE_OUT_OF_RANGE);
    expect(res.body.error.params.maxFutureDays).toBe(30);
  });
});

describe('時段合理性', () => {
  it('與正常班表重疊被拒', async () => {
    const org = await buildLeaveOrg(t);
    const cookies = await org.login(org.staff);
    const { weekday } = upcoming();
    const res = await ot(cookies, {
      startAt: taipei(weekday, '16:00').toISOString(),
      endAt: taipei(weekday, '20:00').toISOString(),
      reason: 'x',
      compensationType: 'payment',
    });
    expect(res.body.error.code).toBe(ErrorCode.OVERTIME_OVERLAPS_SCHEDULE);
  });

  it('假日整日可加班', async () => {
    const org = await buildLeaveOrg(t);
    const cookies = await org.login(org.staff);
    const { saturday } = upcoming();
    const res = await ot(cookies, {
      startAt: taipei(saturday, '09:00').toISOString(),
      endAt: taipei(saturday, '13:00').toISOString(),
      reason: '假日出勤',
      compensationType: 'comp_off',
    });
    expect(res.status).toBe(201);
    expect(res.body.request.requestedMinutes).toBe(240);
  });

  it('與假單時段重疊被拒', async () => {
    const org = await buildLeaveOrg(t);
    const cookies = await org.login(org.staff);
    const { weekday } = upcoming();
    await prisma.leaveRequest.create({
      data: {
        userId: org.staff.id,
        leaveTypeId: org.annual.id,
        startAt: taipei(weekday, '09:00'),
        endAt: taipei(weekday, '22:00'),
        totalMinutes: 480,
        reason: 'x',
        status: 'approved',
      },
    });
    const res = await ot(cookies, evening(weekday));
    expect(res.body.error.code).toBe(ErrorCode.OVERTIME_OVERLAPS_LEAVE);
  });

  it('與既有加班單重疊被拒', async () => {
    const org = await buildLeaveOrg(t);
    const cookies = await org.login(org.staff);
    const { weekday } = upcoming();
    await ot(cookies, evening(weekday)).expect(201);
    const res = await ot(cookies, {
      startAt: taipei(weekday, '20:00').toISOString(),
      endAt: taipei(weekday, '22:00').toISOString(),
      reason: 'x',
      compensationType: 'payment',
    });
    expect(res.body.error.code).toBe(ErrorCode.OVERTIME_PERIOD_OVERLAP);
  });
});

describe('加班時數上限', () => {
  it('超過單日上限被拒並指出上限', async () => {
    const org = await buildLeaveOrg(t);
    await prisma.systemSettings.update({
      where: { id: 'singleton' },
      data: { overtimeDailyLimitMinutes: 240 },
    });
    const cookies = await org.login(org.staff);
    const { weekday } = upcoming();
    await ot(cookies, evening(weekday)).expect(201); // 180 分待簽

    const res = await ot(cookies, {
      startAt: taipei(weekday, '21:30').toISOString(),
      endAt: taipei(weekday, '23:00').toISOString(),
      reason: 'x',
      compensationType: 'payment',
    });
    expect(res.body.error.code).toBe(ErrorCode.OVERTIME_DAILY_LIMIT_EXCEEDED);
    expect(res.body.error.params.limitMinutes).toBe(240);
    expect(res.body.error.params.totalMinutes).toBe(270);
  });

  it('超過單月上限被拒', async () => {
    const org = await buildLeaveOrg(t);
    await prisma.systemSettings.update({
      where: { id: 'singleton' },
      data: { overtimeDailyLimitMinutes: 0, overtimeMonthlyLimitMinutes: 200 },
    });
    const cookies = await org.login(org.staff);
    const { weekday } = upcoming();
    await ot(cookies, evening(weekday)).expect(201); // 180

    const res = await ot(cookies, {
      startAt: taipei(weekday, '21:30').toISOString(),
      endAt: taipei(weekday, '22:00').toISOString(),
      reason: 'x',
      compensationType: 'payment',
    });
    expect(res.body.error.code).toBe(ErrorCode.OVERTIME_MONTHLY_LIMIT_EXCEEDED);
  });
});

describe('取消與撤銷', () => {
  it('申請人可取消待簽核加班單，關卡失效', async () => {
    const org = await buildLeaveOrg(t);
    const cookies = await org.login(org.staff);
    const created = await ot(cookies, evening(upcoming().weekday));
    const id = created.body.request.id;

    const res = await request(app)
      .post('/api/overtimes/' + id + '/cancel')
      .set('Cookie', cookies);
    expect(res.status).toBe(200);
    expect(res.body.request.status).toBe('cancelled');
    const steps = await prisma.approvalStep.findMany({ where: { requestId: id } });
    expect(steps.every((s) => s.status === 'invalidated')).toBe(true);
  });

  it('申請人不可取消已核准的加班單', async () => {
    const org = await buildLeaveOrg(t);
    const cookies = await org.login(org.staff);
    const created = await ot(cookies, evening(upcoming().weekday));
    await prisma.overtimeRequest.update({
      where: { id: created.body.request.id },
      data: { status: 'approved', approvedMinutes: 180 },
    });

    const res = await request(app)
      .post('/api/overtimes/' + created.body.request.id + '/cancel')
      .set('Cookie', cookies);
    expect(res.body.error.code).toBe(ErrorCode.NOT_CANCELLABLE);
  });

  it('管理者撤銷已轉補休的加班單時扣回額度並留稽核', async () => {
    const org = await buildLeaveOrg(t);
    const cookies = await org.login(org.staff);
    const adminCookies = await org.login(org.admin);
    const created = await ot(cookies, evening(upcoming().weekday));
    const id = created.body.request.id;
    await prisma.overtimeRequest.update({
      where: { id },
      data: { status: 'approved', approvedMinutes: 180 },
    });
    const balance = await prisma.leaveBalance.create({
      data: {
        userId: org.staff.id,
        leaveTypeId: org.compOff.id,
        periodStart: new Date('2026-01-01T00:00:00Z'),
        periodEnd: new Date('2026-12-31T00:00:00Z'),
        expiresAt: new Date('2026-12-31T00:00:00Z'),
        grantedMinutes: 180,
        source: 'overtime_conversion',
        sourceOvertimeRequestId: id,
      },
    });

    const res = await request(app)
      .post('/api/overtimes/' + id + '/revoke')
      .set('Cookie', adminCookies)
      .send({ reason: '誤核' });
    expect(res.status).toBe(200);
    expect(res.body.request.status).toBe('revoked');

    const after = await prisma.leaveBalance.findUniqueOrThrow({ where: { id: balance.id } });
    expect(after.isForfeited).toBe(true);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'overtime_revoked' } });
    expect(audit.reason).toBe('誤核');
  });

  it('補休已被使用時拒絕撤銷', async () => {
    const org = await buildLeaveOrg(t);
    const cookies = await org.login(org.staff);
    const adminCookies = await org.login(org.admin);
    const created = await ot(cookies, evening(upcoming().weekday));
    const id = created.body.request.id;
    await prisma.overtimeRequest.update({
      where: { id },
      data: { status: 'approved', approvedMinutes: 180 },
    });
    await prisma.leaveBalance.create({
      data: {
        userId: org.staff.id,
        leaveTypeId: org.compOff.id,
        periodStart: new Date('2026-01-01T00:00:00Z'),
        periodEnd: new Date('2026-12-31T00:00:00Z'),
        expiresAt: new Date('2026-12-31T00:00:00Z'),
        grantedMinutes: 180,
        usedMinutes: 60,
        source: 'overtime_conversion',
        sourceOvertimeRequestId: id,
      },
    });

    const res = await request(app)
      .post('/api/overtimes/' + id + '/revoke')
      .set('Cookie', adminCookies)
      .send({ reason: '誤核' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe(ErrorCode.COMP_OFF_ALREADY_USED);
    expect(res.body.error.params.usedMinutes).toBe(60);
  });
});

describe('加班單查詢', () => {
  it('詳情顯示申請與核准時數及簽核歷程，並套用可視範圍', async () => {
    const org = await buildLeaveOrg(t);
    const cookies = await org.login(org.staff);
    const created = await ot(cookies, evening(upcoming().weekday));
    const id = created.body.request.id;
    await prisma.overtimeRequest.update({ where: { id }, data: { approvedMinutes: 120 } });

    const res = await request(app)
      .get('/api/overtimes/' + id)
      .set('Cookie', cookies);
    expect(res.status).toBe(200);
    expect(res.body.request.requestedMinutes).toBe(180);
    expect(res.body.request.approvedMinutes).toBe(120);
    expect(res.body.approvalHistory).toHaveLength(1);

    const denied = await request(app)
      .get('/api/overtimes/' + id)
      .set('Cookie', await org.login(org.colleague));
    expect(denied.status).toBe(403);
  });

  it('清單可依補償方式篩選', async () => {
    const org = await buildLeaveOrg(t);
    const cookies = await org.login(org.staff);
    const { weekday, saturday } = upcoming();
    await ot(cookies, evening(weekday)).expect(201);
    await ot(cookies, {
      startAt: taipei(saturday, '09:00').toISOString(),
      endAt: taipei(saturday, '12:00').toISOString(),
      reason: 'x',
      compensationType: 'payment',
    }).expect(201);

    const res = await request(app)
      .get('/api/overtimes')
      .query({ compensationType: 'payment' })
      .set('Cookie', cookies);
    expect(res.body.total).toBe(1);
    expect(res.body.items[0].compensationType).toBe('payment');
  });
});
