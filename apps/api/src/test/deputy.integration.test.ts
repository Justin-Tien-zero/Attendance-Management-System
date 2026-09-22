import { ErrorCode } from '@ams/shared';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from './app-fixture';
import { buildApprovalOrg } from './approval-fixture';
import { closeTestPrisma, resetDatabase } from './db';

const t = createTestApp();
const { app, prisma, mailer } = t;

const respond = (id: string, cookies: string, body: Record<string, unknown>) =>
  request(app)
    .post('/api/deputies/' + id + '/respond')
    .set('Cookie', cookies)
    .send(body);

beforeEach(async () => {
  await resetDatabase(prisma);
  mailer.clear();
});

afterAll(async () => {
  await closeTestPrisma();
});

describe('代理人接受與拒絕', () => {
  it('送單時寄出代理邀請', async () => {
    const org = await buildApprovalOrg(t);
    await org.submitLeave(5);
    const mail = mailer.lastTo(org.colleague.email);
    expect(mail?.template).toBe('deputy_invitation');
    expect(mail?.data.requesterName).toBe('組員');
  });

  it('代理人接受後狀態變更並通知申請人', async () => {
    const org = await buildApprovalOrg(t);
    const id = await org.submitLeave(5);
    mailer.clear();

    const res = await respond(id, await org.login(org.colleague), { accept: true });
    expect(res.status).toBe(200);
    expect(res.body.deputyStatus).toBe('accepted');

    const mail = mailer.lastTo(org.staff.email);
    expect(mail?.template).toBe('deputy_response');
    expect(mail?.data.accepted).toBe(true);
  });

  it('拒絕需填原因，並通知申請人重新指定', async () => {
    const org = await buildApprovalOrg(t);
    const id = await org.submitLeave(5);
    const cookies = await org.login(org.colleague);

    const noReason = await respond(id, cookies, { accept: false });
    expect(noReason.status).toBe(400);

    mailer.clear();
    await respond(id, cookies, { accept: false, reason: '當天也請假' }).expect(200);
    const r = await prisma.leaveRequest.findUniqueOrThrow({ where: { id } });
    expect(r.deputyStatus).toBe('rejected');
    expect(r.deputyRejectionReason).toBe('當天也請假');

    const mail = mailer.lastTo(org.staff.email);
    expect(mail?.data.accepted).toBe(false);
    expect(mail?.data.reason).toBe('當天也請假');
  });

  it('非被指定者不可回應', async () => {
    const org = await buildApprovalOrg(t);
    const id = await org.submitLeave(5);
    const res = await respond(id, await org.login(org.manager), { accept: true });
    expect(res.status).toBe(403);
  });
});

describe('重新指定代理人', () => {
  it('被拒絕後申請人可改指定他人，狀態重設並寄出新邀請', async () => {
    const org = await buildApprovalOrg(t);
    const id = await org.submitLeave(5);
    await respond(id, await org.login(org.colleague), { accept: false, reason: 'x' }).expect(200);
    mailer.clear();

    const res = await request(app)
      .post('/api/deputies/' + id + '/change')
      .set('Cookie', await org.login(org.staff))
      .send({ deputyId: org.manager.id });
    expect(res.status).toBe(200);
    expect(res.body.deputyStatus).toBe('pending');
    expect(mailer.lastTo(org.manager.email)?.template).toBe('deputy_invitation');
  });

  it('已核准的假單申請人不可自行更換，管理者可換且需原因', async () => {
    const org = await buildApprovalOrg(t);
    const id = await org.submitLeave(5);
    await prisma.leaveRequest.update({
      where: { id },
      data: { status: 'approved', deputyStatus: 'accepted' },
    });

    const byStaff = await request(app)
      .post('/api/deputies/' + id + '/change')
      .set('Cookie', await org.login(org.staff))
      .send({ deputyId: org.manager.id });
    expect(byStaff.body.error.code).toBe(ErrorCode.DEPUTY_CHANGE_REQUIRES_ADMIN);

    const admin = await org.login(org.admin);
    const noReason = await request(app)
      .post('/api/deputies/' + id + '/change')
      .set('Cookie', admin)
      .send({ deputyId: org.manager.id });
    expect(noReason.body.error.code).toBe(ErrorCode.ADJUSTMENT_REASON_REQUIRED);

    await request(app)
      .post('/api/deputies/' + id + '/change')
      .set('Cookie', admin)
      .send({ deputyId: org.manager.id, adminReason: '原代理人離職' })
      .expect(200);
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'deputy_changed_by_admin' },
    });
    expect(audit.reason).toBe('原代理人離職');
  });
});

describe('代理事項查詢', () => {
  it('列出我指定他人與他人指定我的紀錄', async () => {
    const org = await buildApprovalOrg(t);
    const id = await org.submitLeave(5);

    const mine = await request(app)
      .get('/api/deputies')
      .set('Cookie', await org.login(org.staff));
    expect(mine.body.assignedByMe).toHaveLength(1);
    expect(mine.body.assignedByMe[0].leaveRequestId).toBe(id);
    expect(mine.body.assignedToMe).toHaveLength(0);

    const theirs = await request(app)
      .get('/api/deputies')
      .set('Cookie', await org.login(org.colleague));
    expect(theirs.body.assignedToMe).toHaveLength(1);
    expect(theirs.body.assignedToMe[0].requesterName).toBe('組員');
    expect(theirs.body.assignedToMe[0].status).toBe('pending');
  });
});
