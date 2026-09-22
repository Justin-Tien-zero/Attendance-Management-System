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

describe('逐關順序', () => {
  it('第二關簽核人提前簽核被拒', async () => {
    const org = await buildApprovalOrg(t);
    const id = await org.submitLeave(5); // 兩關
    const step2 = await org.stepOf(id, 2);

    const res = await org.approve(step2.id, await org.login(org.director));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe(ErrorCode.APPROVAL_STEP_NOT_ACTIVE);
  });

  it('第一關核准後單據仍為待簽核，第二關成為待簽', async () => {
    const org = await buildApprovalOrg(t);
    const id = await org.submitLeave(5);
    const step1 = await org.stepOf(id, 1);

    const res = await org.approve(step1.id, await org.login(org.manager), { comment: '同意' });
    expect(res.status).toBe(200);
    expect(res.body.finalized).toBe(false);

    const request = await prisma.leaveRequest.findUniqueOrThrow({ where: { id } });
    expect(request.status).toBe('pending');
    expect((await org.stepOf(id, 1)).status).toBe('approved');
    expect((await org.stepOf(id, 2)).status).toBe('pending');
    // 額度尚未扣抵
    const balance = await prisma.leaveBalance.findFirstOrThrow({ where: { userId: org.staff.id } });
    expect(balance.usedMinutes).toBe(0);
  });

  it('尚未輪到的關卡不出現在簽核人的待辦', async () => {
    const org = await buildApprovalOrg(t);
    await org.submitLeave(5);
    const res = await org.pending(await org.login(org.director));
    expect(res.body.total).toBe(0);
  });

  it('非指定簽核人不可核准', async () => {
    const org = await buildApprovalOrg(t);
    const id = await org.submitLeave();
    const step1 = await org.stepOf(id, 1);
    const res = await org.approve(step1.id, await org.login(org.colleague));
    expect(res.status).toBe(403);
  });
});

describe('核准最後一關', () => {
  it('請假單核准後扣抵額度並記錄簽核人與時間', async () => {
    const org = await buildApprovalOrg(t);
    const id = await org.submitLeave();
    const step1 = await org.stepOf(id, 1);

    const res = await org.approve(step1.id, await org.login(org.manager), { comment: '准' });
    expect(res.body.finalized).toBe(true);
    expect(res.body.requestStatus).toBe('approved');

    const balance = await prisma.leaveBalance.findFirstOrThrow({ where: { userId: org.staff.id } });
    expect(balance.usedMinutes).toBe(480);
    const step = await org.stepOf(id, 1);
    expect(step.actedById).toBe(org.manager.id);
    expect(step.comment).toBe('准');
    expect(step.actedAt).not.toBeNull();
  });

  it('兩關依序核准後單據核准', async () => {
    const org = await buildApprovalOrg(t);
    const id = await org.submitLeave(5);
    // 代理人需先接受，否則最後一關不得完成
    await prisma.leaveRequest.update({ where: { id }, data: { deputyStatus: 'accepted' } });

    await org.approve((await org.stepOf(id, 1)).id, await org.login(org.manager)).expect(200);
    const final = await org.approve((await org.stepOf(id, 2)).id, await org.login(org.director));
    expect(final.body.finalized).toBe(true);

    const request = await prisma.leaveRequest.findUniqueOrThrow({ where: { id } });
    expect(request.status).toBe('approved');
    expect(
      (await prisma.leaveBalance.findFirstOrThrow({ where: { userId: org.staff.id } })).usedMinutes,
    ).toBe(2400);
  });

  it('額度扣抵失敗時單據與關卡皆不得標記為已核准', async () => {
    const org = await buildApprovalOrg(t);
    const id = await org.submitLeave();
    // 送單後額度被管理者扣光，核准時扣抵必然失敗
    await prisma.leaveBalance.updateMany({
      where: { userId: org.staff.id },
      data: { grantedMinutes: 480, usedMinutes: 480 },
    });

    const res = await org.approve((await org.stepOf(id, 1)).id, await org.login(org.manager));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ErrorCode.INSUFFICIENT_BALANCE);

    expect((await prisma.leaveRequest.findUniqueOrThrow({ where: { id } })).status).toBe('pending');
    expect((await org.stepOf(id, 1)).status).toBe('pending');
  });

  it('代理人尚未確認時最後一關不得核准', async () => {
    const org = await buildApprovalOrg(t);
    const id = await org.submitLeave(5);
    await org.approve((await org.stepOf(id, 1)).id, await org.login(org.manager)).expect(200);

    const res = await org.approve((await org.stepOf(id, 2)).id, await org.login(org.director));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ErrorCode.DEPUTY_NOT_CONFIRMED);
  });

  it('核准後涵蓋日期的出勤判定重算', async () => {
    const org = await buildApprovalOrg(t);
    // 先有一筆遲到的打卡（假單日 2027-03-01 上午）
    await prisma.attendanceRecord.create({
      data: {
        userId: org.staff.id,
        workDate: new Date('2027-03-01T00:00:00Z'),
        clockInAt: new Date('2027-03-01T05:05:00Z'),
        status: 'late',
      },
    });
    const cookies = await org.login(org.staff);
    const { default: request } = await import('supertest');
    const res = await request(t.app).post('/api/leaves').set('Cookie', cookies).send({
      leaveTypeId: org.annual.id,
      unit: 'hourly',
      startDate: '2027-03-01',
      startTime: '09:00',
      endTime: '13:00',
      reason: '上午看診',
    });
    const id = res.body.request.id;
    await org.approve((await org.stepOf(id, 1)).id, await org.login(org.manager)).expect(200);

    const record = await prisma.attendanceRecord.findFirstOrThrow({
      where: { userId: org.staff.id },
    });
    expect(record.status).toBe('normal');
  });
});
