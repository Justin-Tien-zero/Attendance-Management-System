import { ErrorCode } from '@ams/shared';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from './app-fixture';
import { buildApprovalOrg } from './approval-fixture';
import { closeTestPrisma, resetDatabase } from './db';

const t = createTestApp();
const { app, prisma, mailer } = t;

beforeEach(async () => {
  await resetDatabase(prisma);
  mailer.clear();
});

afterAll(async () => {
  await closeTestPrisma();
});

describe('通知', () => {
  it('信中的假別顯示名稱而非代碼，且依各收件者的語系呈現', async () => {
    const org = await buildApprovalOrg(t);
    await prisma.user.update({ where: { id: org.manager.id }, data: { locale: 'ja' } });
    const id = await org.submitLeave(5);
    await prisma.leaveRequest.update({ where: { id }, data: { deputyStatus: 'accepted' } });

    const toManager = mailer.lastTo(org.manager.email);
    expect(toManager?.locale).toBe('ja');
    expect(toManager?.data).toMatchObject({ leaveTypeName: '年次有給休暇' });

    // 同一張單進到下一關，收件者是繁中語系，名稱跟著換
    await org.approve((await org.stepOf(id, 1)).id, await org.login(org.manager)).expect(200);
    expect(mailer.lastTo(org.director.email)?.data).toMatchObject({ leaveTypeName: '特休' });
  });

  it('送單通知第一關、進入下一關通知第二關、核准與駁回通知申請人', async () => {
    const org = await buildApprovalOrg(t);
    const id = await org.submitLeave(5);
    await prisma.leaveRequest.update({ where: { id }, data: { deputyStatus: 'accepted' } });

    expect(mailer.lastTo(org.manager.email)?.template).toBe('approval_pending');
    expect(mailer.lastTo(org.director.email)).toBeUndefined();

    await org.approve((await org.stepOf(id, 1)).id, await org.login(org.manager)).expect(200);
    expect(mailer.lastTo(org.director.email)?.template).toBe('approval_pending');

    await org.approve((await org.stepOf(id, 2)).id, await org.login(org.director)).expect(200);
    expect(mailer.lastTo(org.staff.email)?.template).toBe('approval_approved');

    mailer.clear();
    // 第一張已用光額度，補一筆再送第二張
    await prisma.leaveBalance.create({
      data: {
        userId: org.staff.id,
        leaveTypeId: org.annual.id,
        periodStart: new Date('2026-06-01T00:00:00Z'),
        periodEnd: new Date('2027-12-31T00:00:00Z'),
        expiresAt: new Date('2027-12-31T00:00:00Z'),
        grantedMinutes: 480,
        source: 'manual',
      },
    });
    const id2 = await org.submitLeave(1, {
      unit: 'full_day',
      startDate: '2027-03-15',
    });
    await org
      .reject((await org.stepOf(id2, 1)).id, await org.login(org.manager), { comment: '不行' })
      .expect(200);
    const rejected = mailer.lastTo(org.staff.email);
    expect(rejected?.template).toBe('approval_rejected');
    expect(rejected?.data.comment).toBe('不行');
    expect(rejected?.data.approverName).toBe('經理');
  });
});

describe('待簽清單與批次', () => {
  it('清單跨請假與加班合併並顯示關卡進度', async () => {
    const org = await buildApprovalOrg(t);
    await org.submitLeave(5);
    await org.submitOvertime();

    const res = await org.pending(await org.login(org.manager));
    expect(res.body.total).toBe(2);
    const types = res.body.items.map((i: { requestType: string }) => i.requestType).sort();
    expect(types).toEqual(['leave', 'overtime']);
    const leave = res.body.items.find((i: { requestType: string }) => i.requestType === 'leave');
    expect(leave.stepOrder).toBe(1);
    expect(leave.totalSteps).toBe(2);
    expect(leave.requesterName).toBe('組員');

    const onlyLeave = await org.pending(await org.login(org.manager), { requestType: 'leave' });
    expect(onlyLeave.body.total).toBe(1);
  });

  it('首頁待簽件數', async () => {
    const org = await buildApprovalOrg(t);
    await org.submitLeave();
    await org.submitOvertime();
    const res = await request(app)
      .get('/api/approvals/pending/count')
      .set('Cookie', await org.login(org.manager));
    expect(res.body.count).toBe(2);
  });

  it('批次核准逐筆獨立處理，一筆失敗不影響其餘', async () => {
    const org = await buildApprovalOrg(t);
    const leaveId = await org.submitLeave();
    const otId = await org.submitOvertime();
    const leaveStep = await org.stepOf(leaveId, 1);
    const otStep = await org.stepOf(otId, 1);
    await prisma.leaveBalance.updateMany({
      where: { userId: org.staff.id },
      data: { grantedMinutes: 480, usedMinutes: 480 },
    });

    const res = await request(app)
      .post('/api/approvals/batch-approve')
      .set('Cookie', await org.login(org.manager))
      .send({ stepIds: [leaveStep.id, otStep.id] });

    expect(res.status).toBe(200);
    expect(res.body.succeeded).toEqual([otStep.id]);
    expect(res.body.failed).toHaveLength(1);
    expect(res.body.failed[0].stepId).toBe(leaveStep.id);
    expect(res.body.failed[0].code).toBe(ErrorCode.INSUFFICIENT_BALANCE);
    expect((await prisma.overtimeRequest.findUniqueOrThrow({ where: { id: otId } })).status).toBe(
      'approved',
    );
  });
});

describe('歷程與改派', () => {
  it('簽核歷程含原指定與實際簽核人，且無端點可修改', async () => {
    const org = await buildApprovalOrg(t);
    const id = await org.submitLeave();
    await org
      .approve((await org.stepOf(id, 1)).id, await org.login(org.manager), { comment: '准' })
      .expect(200);

    const res = await request(app)
      .get('/api/leaves/' + id)
      .set('Cookie', await org.login(org.staff));
    const h = res.body.approvalHistory[0];
    expect(h.approverName).toBe('經理');
    expect(h.actedByName).toBe('經理');
    expect(h.comment).toBe('准');

    const step = await org.stepOf(id, 1);
    const admin = await org.login(org.admin);
    for (const method of ['patch', 'put', 'delete'] as const) {
      const r = await request(app)
        [method]('/api/approvals/steps/' + step.id)
        .set('Cookie', admin)
        .send({ comment: '竄改' });
      expect(r.status).toBe(404);
    }
    expect((await org.stepOf(id, 1)).comment).toBe('准');
  });

  it('管理者改派待簽關卡後原簽核人清單不再包含該件', async () => {
    const org = await buildApprovalOrg(t);
    const id = await org.submitLeave();
    const step = await org.stepOf(id, 1);
    const admin = await org.login(org.admin);

    const res = await request(app)
      .post('/api/approvals/steps/' + step.id + '/reassign')
      .set('Cookie', admin)
      .send({ approverId: org.director.id, reason: '經理出差' });
    expect(res.status).toBe(200);

    expect((await org.pending(await org.login(org.manager))).body.total).toBe(0);
    expect((await org.pending(await org.login(org.director))).body.total).toBe(1);
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'approver_reassigned' },
    });
    expect(audit.reason).toBe('經理出差');
    expect(mailer.lastTo(org.director.email)?.template).toBe('approval_pending');
  });
});
