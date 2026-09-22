import { ErrorCode } from '@ams/shared';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from './app-fixture';
import { buildApprovalOrg } from './approval-fixture';
import { closeTestPrisma, resetDatabase } from './db';

const t = createTestApp();
const { prisma, mailer } = t;

beforeEach(async () => {
  await resetDatabase(prisma);
  mailer.clear();
});

afterAll(async () => {
  await closeTestPrisma();
});

describe('加班單核准', () => {
  it('轉補休的加班單核准後建立補休額度', async () => {
    const org = await buildApprovalOrg(t);
    const id = await org.submitOvertime('comp_off');
    await org.approve((await org.stepOf(id, 1)).id, await org.login(org.manager)).expect(200);

    const ot = await prisma.overtimeRequest.findUniqueOrThrow({ where: { id } });
    expect(ot.status).toBe('approved');
    expect(ot.approvedMinutes).toBe(180);
    const balance = await prisma.leaveBalance.findUniqueOrThrow({
      where: { sourceOvertimeRequestId: id },
    });
    expect(balance.grantedMinutes).toBe(180);
    expect(balance.leaveTypeId).toBe(org.compOff.id);
  });

  it('領加班費的加班單核准後不建立補休額度', async () => {
    const org = await buildApprovalOrg(t);
    const id = await org.submitOvertime('payment');
    await org.approve((await org.stepOf(id, 1)).id, await org.login(org.manager)).expect(200);

    expect((await prisma.overtimeRequest.findUniqueOrThrow({ where: { id } })).status).toBe(
      'approved',
    );
    expect(await prisma.leaveBalance.count({ where: { sourceOvertimeRequestId: id } })).toBe(0);
  });

  it('簽核人可調降核准時數並需填意見', async () => {
    const org = await buildApprovalOrg(t);
    const id = await org.submitOvertime('comp_off');
    const cookies = await org.login(org.manager);
    const step = await org.stepOf(id, 1);

    const noComment = await org.approve(step.id, cookies, { approvedMinutes: 120 });
    expect(noComment.body.error.code).toBe(ErrorCode.REJECTION_COMMENT_REQUIRED);

    await org.approve(step.id, cookies, { approvedMinutes: 120, comment: '扣除用餐' }).expect(200);
    const ot = await prisma.overtimeRequest.findUniqueOrThrow({ where: { id } });
    expect(ot.requestedMinutes).toBe(180);
    expect(ot.approvedMinutes).toBe(120);
    const balance = await prisma.leaveBalance.findUniqueOrThrow({
      where: { sourceOvertimeRequestId: id },
    });
    expect(balance.grantedMinutes).toBe(120);
  });

  it('核准時數超過申請時數被拒', async () => {
    const org = await buildApprovalOrg(t);
    const id = await org.submitOvertime();
    const res = await org.approve((await org.stepOf(id, 1)).id, await org.login(org.manager), {
      approvedMinutes: 240,
      comment: 'x',
    });
    expect(res.body.error.code).toBe(ErrorCode.APPROVED_MINUTES_EXCEED_REQUESTED);
  });

  it('補休額度建立失敗時加班單不得標記為已核准', async () => {
    const org = await buildApprovalOrg(t);
    const id = await org.submitOvertime('comp_off');
    // 移除補休假別，讓額度建立必然失敗
    await prisma.leaveType.delete({ where: { id: org.compOff.id } });

    const res = await org.approve((await org.stepOf(id, 1)).id, await org.login(org.manager));
    expect(res.status).toBe(404);
    expect((await prisma.overtimeRequest.findUniqueOrThrow({ where: { id } })).status).toBe(
      'pending',
    );
    expect((await org.stepOf(id, 1)).status).toBe('pending');
  });
});

describe('駁回', () => {
  it('駁回必須填寫意見', async () => {
    const org = await buildApprovalOrg(t);
    const id = await org.submitLeave();
    const res = await org.reject((await org.stepOf(id, 1)).id, await org.login(org.manager), {});
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ErrorCode.VALIDATION_FAILED);
  });

  it('第一關駁回後整張單據駁回，第二關失效且不出現在其待辦', async () => {
    const org = await buildApprovalOrg(t);
    const id = await org.submitLeave(5);
    await org
      .reject((await org.stepOf(id, 1)).id, await org.login(org.manager), { comment: '人力不足' })
      .expect(200);

    expect((await prisma.leaveRequest.findUniqueOrThrow({ where: { id } })).status).toBe(
      'rejected',
    );
    expect((await org.stepOf(id, 2)).status).toBe('invalidated');
    const res = await org.pending(await org.login(org.director));
    expect(res.body.total).toBe(0);
  });

  it('對已駁回的單據再次簽核被拒', async () => {
    const org = await buildApprovalOrg(t);
    const id = await org.submitLeave();
    const step = await org.stepOf(id, 1);
    const cookies = await org.login(org.manager);
    await org.reject(step.id, cookies, { comment: '否' }).expect(200);

    const res = await org.approve(step.id, cookies);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe(ErrorCode.REQUEST_ALREADY_CLOSED);
  });
});
