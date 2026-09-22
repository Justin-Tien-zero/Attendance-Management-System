import { ErrorCode } from '@ams/shared';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from './app-fixture';
import { closeTestPrisma, resetDatabase } from './db';
import { buildLeaveOrg } from './leave-fixture';

const t = createTestApp();
const { app, prisma } = t;
const FUTURE = '2027-03-01';
const PAST = '2026-03-02';

type Org = Awaited<ReturnType<typeof buildLeaveOrg>>;

async function pendingLeave(org: Org, cookies: string, date = FUTURE) {
  const res = await request(app).post('/api/leaves').set('Cookie', cookies).send({
    leaveTypeId: org.annual.id,
    unit: 'full_day',
    startDate: date,
    reason: '請假',
  });
  return res.body.request.id as string;
}

/** 管理者代建一張過去日期的假單。 */
async function pastLeave(org: Org) {
  const adminCookies = await org.login(org.admin);
  const res = await request(app).post('/api/leaves/for-user').set('Cookie', adminCookies).send({
    userId: org.staff.id,
    leaveTypeId: org.annual.id,
    unit: 'full_day',
    startDate: PAST,
    reason: '補登',
    adminReason: '補登',
  });
  return { id: res.body.request.id as string, adminCookies };
}

/** 直接把假單設為已核准並扣抵額度，模擬簽核完成。 */
async function approveDirectly(
  requestId: string,
  userId: string,
  leaveTypeId: string,
  minutes: number,
) {
  const balance = await prisma.leaveBalance.findFirstOrThrow({ where: { userId, leaveTypeId } });
  await prisma.leaveRequest.update({ where: { id: requestId }, data: { status: 'approved' } });
  await prisma.approvalStep.updateMany({ where: { requestId }, data: { status: 'approved' } });
  await prisma.leaveBalance.update({
    where: { id: balance.id },
    data: { usedMinutes: { increment: minutes } },
  });
  await prisma.leaveBalanceTransaction.create({
    data: {
      balanceId: balance.id,
      userId,
      leaveTypeId,
      type: 'deduction',
      deltaMinutes: -minutes,
      relatedRequestType: 'leave',
      relatedRequestId: requestId,
    },
  });
  return balance.id;
}

const cancel = (id: string, cookies: string, body: Record<string, unknown> = {}) =>
  request(app)
    .post('/api/leaves/' + id + '/cancel')
    .set('Cookie', cookies)
    .send(body);

beforeEach(async () => {
  await resetDatabase(prisma);
});

afterAll(async () => {
  await closeTestPrisma();
});

describe('取消請假單', () => {
  it('待簽核假單可由申請人取消，關卡一併失效', async () => {
    const org = await buildLeaveOrg(t);
    const cookies = await org.login(org.staff);
    const id = await pendingLeave(org, cookies);

    const res = await cancel(id, cookies);
    expect(res.status).toBe(200);
    expect(res.body.request.status).toBe('cancelled');

    const steps = await prisma.approvalStep.findMany({ where: { requestId: id } });
    expect(steps.every((s) => s.status === 'invalidated')).toBe(true);
  });

  it('已核准且未開始的假單取消後額度全額回補', async () => {
    const org = await buildLeaveOrg(t);
    const cookies = await org.login(org.staff);
    const id = await pendingLeave(org, cookies);
    const balanceId = await approveDirectly(id, org.staff.id, org.annual.id, 480);

    await cancel(id, cookies).expect(200);

    expect(
      (await prisma.leaveBalance.findUniqueOrThrow({ where: { id: balanceId } })).usedMinutes,
    ).toBe(0);
    const refund = await prisma.leaveBalanceTransaction.findFirstOrThrow({
      where: { type: 'refund', relatedRequestId: id },
    });
    expect(refund.deltaMinutes).toBe(480);
  });

  it('已開始的已核准假單申請人不可自行取消', async () => {
    const org = await buildLeaveOrg(t);
    const cookies = await org.login(org.staff);
    const { id } = await pastLeave(org);
    await approveDirectly(id, org.staff.id, org.annual.id, 480);

    const res = await cancel(id, cookies);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ErrorCode.CANCELLATION_REQUIRES_ADMIN);
  });

  it('已開始的假單由管理者取消需填原因並留稽核', async () => {
    const org = await buildLeaveOrg(t);
    const { id, adminCookies } = await pastLeave(org);
    await approveDirectly(id, org.staff.id, org.annual.id, 480);

    const noReason = await cancel(id, adminCookies);
    expect(noReason.body.error.code).toBe(ErrorCode.ADJUSTMENT_REASON_REQUIRED);

    await cancel(id, adminCookies, { reason: '員工銷假' }).expect(200);
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'leave_cancelled_by_admin' },
    });
    expect(audit.reason).toBe('員工銷假');
  });

  it('已駁回的假單不可取消', async () => {
    const org = await buildLeaveOrg(t);
    const cookies = await org.login(org.staff);
    const id = await pendingLeave(org, cookies);
    await prisma.leaveRequest.update({ where: { id }, data: { status: 'rejected' } });

    expect((await cancel(id, cookies)).body.error.code).toBe(ErrorCode.NOT_CANCELLABLE);
  });

  it('他人不可取消不屬於自己的假單', async () => {
    const org = await buildLeaveOrg(t);
    const id = await pendingLeave(org, await org.login(org.staff));
    const res = await cancel(id, await org.login(org.colleague));
    expect(res.status).toBe(403);
  });
});
