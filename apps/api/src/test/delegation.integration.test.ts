import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from './app-fixture';
import { buildApprovalOrg } from './approval-fixture';
import { closeTestPrisma, resetDatabase } from './db';

const t = createTestApp();
const { app, prisma, mailer } = t;

type Org = Awaited<ReturnType<typeof buildApprovalOrg>>;

/** 讓經理「此刻」正在已核准且代理人已接受的假期中，代理人為 deputyId。 */
async function managerOnLeave(org: Org, deputyId: string, overrides: Record<string, unknown> = {}) {
  return prisma.leaveRequest.create({
    data: {
      userId: org.manager.id,
      leaveTypeId: org.annual.id,
      startAt: new Date(Date.now() - 60 * 60_000),
      endAt: new Date(Date.now() + 24 * 60 * 60_000),
      totalMinutes: 480,
      reason: '經理休假',
      status: 'approved',
      deputyId,
      deputyStatus: 'accepted',
      ...overrides,
    },
  });
}

beforeEach(async () => {
  await resetDatabase(prisma);
  mailer.clear();
});

afterAll(async () => {
  await closeTestPrisma();
});

describe('假期內簽核權的轉派', () => {
  it('假期內既有待簽件出現在代理人清單並標示原簽核人', async () => {
    const org = await buildApprovalOrg(t);
    const id = await org.submitLeave(); // 待簽人：經理
    await managerOnLeave(org, org.director.id);

    const res = await org.pending(await org.login(org.director));
    expect(res.body.total).toBe(1);
    expect(res.body.items[0].requestId).toBe(id);
    expect(res.body.items[0].isDelegated).toBe(true);
    expect(res.body.items[0].onBehalfOfName).toBe('經理');
  });

  it('假期內新產生的待簽件也直接出現在代理人清單', async () => {
    const org = await buildApprovalOrg(t);
    await managerOnLeave(org, org.director.id);
    await org.submitLeave();

    const res = await org.pending(await org.login(org.director));
    expect(res.body.total).toBe(1);
    expect(res.body.items[0].isDelegated).toBe(true);
  });

  it('代理人核准轉派單據，效力同原簽核人，歷程記錄兩者', async () => {
    const org = await buildApprovalOrg(t);
    const id = await org.submitLeave();
    await managerOnLeave(org, org.director.id);
    const step = await org.stepOf(id, 1);

    await org.approve(step.id, await org.login(org.director), { comment: '代簽' }).expect(200);

    expect((await prisma.leaveRequest.findUniqueOrThrow({ where: { id } })).status).toBe(
      'approved',
    );
    const res = await request(app)
      .get('/api/leaves/' + id)
      .set('Cookie', await org.login(org.staff));
    const h = res.body.approvalHistory[0];
    expect(h.approverName).toBe('經理');
    expect(h.actedByName).toBe('總監');
  });

  it('代理人尚未接受時不轉派', async () => {
    const org = await buildApprovalOrg(t);
    await org.submitLeave();
    await managerOnLeave(org, org.director.id, { deputyStatus: 'pending' });

    expect((await org.pending(await org.login(org.director))).body.total).toBe(0);
    expect((await org.pending(await org.login(org.manager))).body.total).toBe(1);
  });

  it('假單未核准時不轉派', async () => {
    const org = await buildApprovalOrg(t);
    await org.submitLeave();
    await managerOnLeave(org, org.director.id, { status: 'pending' });
    expect((await org.pending(await org.login(org.director))).body.total).toBe(0);
  });

  it('假期結束後未處理的件回歸原簽核人', async () => {
    const org = await buildApprovalOrg(t);
    await org.submitLeave();
    const leave = await managerOnLeave(org, org.director.id);

    expect((await org.pending(await org.login(org.director))).body.total).toBe(1);

    // 假期結束（endAt 移到過去）
    await prisma.leaveRequest.update({
      where: { id: leave.id },
      data: { endAt: new Date(Date.now() - 1000) },
    });
    expect((await org.pending(await org.login(org.director))).body.total).toBe(0);
    expect((await org.pending(await org.login(org.manager))).body.total).toBe(1);
  });

  it('假單被取消後立即回歸原簽核人', async () => {
    const org = await buildApprovalOrg(t);
    await org.submitLeave();
    const leave = await managerOnLeave(org, org.director.id);
    expect((await org.pending(await org.login(org.director))).body.total).toBe(1);

    await prisma.leaveRequest.update({ where: { id: leave.id }, data: { status: 'cancelled' } });
    expect((await org.pending(await org.login(org.director))).body.total).toBe(0);
    expect((await org.pending(await org.login(org.manager))).body.total).toBe(1);
  });

  it('代理人不得代簽自己提出的單據，該件保留給原簽核人', async () => {
    const org = await buildApprovalOrg(t);
    // 同事送單（待簽人：經理），經理的代理人正是同事
    const cookies = await org.login(org.colleague);
    const personal = await prisma.leaveType.create({
      data: { code: 'personal', deductsBalance: false },
    });
    const created = await request(app).post('/api/leaves').set('Cookie', cookies).send({
      leaveTypeId: personal.id,
      unit: 'full_day',
      startDate: '2027-04-05',
      reason: '事假',
    });
    expect(created.status).toBe(201);
    await managerOnLeave(org, org.colleague.id);

    expect((await org.pending(cookies)).body.total).toBe(0);
    expect((await org.pending(await org.login(org.manager))).body.total).toBe(1);

    const step = await org.stepOf(created.body.request.id, 1);
    const attempt = await org.approve(step.id, cookies);
    expect(attempt.status).toBe(403);
  });
});
