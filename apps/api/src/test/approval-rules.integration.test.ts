import { ErrorCode } from '@ams/shared';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { type AppError } from '../lib/app-error';
import { hashPassword } from '../lib/password';
import { expandApprovalSteps } from '../modules/approval/expand.service';
import { cookieHeader, createTestApp } from './app-fixture';
import { closeTestPrisma, resetDatabase } from './db';
import { createUser, createWorkSchedule } from './factories';

const { app, prisma } = createTestApp();
const PASSWORD = 'Passw0rd';
const REQ = '11111111-1111-4111-8111-111111111111';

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

/** 預設規則（請假 1 關）與特休超過三天加簽規則（2 關）。 */
async function seedRules(annualId: string) {
  await prisma.approvalFlowRule.create({
    data: { name: '預設', requestType: 'leave', requiredSteps: 1, isDefault: true },
  });
  await prisma.approvalFlowRule.create({
    data: { name: '預設加班', requestType: 'overtime', requiredSteps: 1, isDefault: true },
  });
  await prisma.approvalFlowRule.create({
    data: {
      name: '特休長假',
      requestType: 'leave',
      leaveTypeId: annualId,
      minMinutes: 1441,
      requiredSteps: 2,
    },
  });
}

async function buildOrg() {
  const schedule = await createWorkSchedule(prisma, { isDefault: true });
  const admin = await createUser(prisma, {
    role: 'admin',
    workScheduleId: schedule.id,
    name: 'CEO',
  });
  const director = await createUser(prisma, {
    workScheduleId: schedule.id,
    managerId: admin.id,
    name: '總監',
  });
  const manager = await createUser(prisma, {
    workScheduleId: schedule.id,
    managerId: director.id,
    name: '經理',
  });
  const staff = await createUser(prisma, {
    workScheduleId: schedule.id,
    managerId: manager.id,
    name: '組員',
  });
  const annual = await prisma.leaveType.create({ data: { code: 'annual', isSystem: true } });
  await seedRules(annual.id);
  return { schedule, admin, director, manager, staff, annual };
}

beforeEach(async () => {
  await resetDatabase(prisma);
});

afterAll(async () => {
  await closeTestPrisma();
});

describe('關卡展開', () => {
  it('三天以下特休展開一關，簽核人為直屬主管', async () => {
    const { staff, manager, annual } = await buildOrg();

    const result = await expandApprovalSteps(prisma, {
      requestType: 'leave',
      requestId: REQ,
      requesterId: staff.id,
      leaveTypeId: annual.id,
      minutes: 480,
    });

    expect(result.requiredSteps).toBe(1);
    expect(result.approverIds).toEqual([manager.id]);
    const steps = await prisma.approvalStep.findMany({
      where: { requestId: REQ },
      orderBy: { stepOrder: 'asc' },
    });
    expect(steps).toHaveLength(1);
    expect(steps[0]?.status).toBe('pending');
  });

  it('超過三天的特休展開兩關，第一關待簽、第二關等待', async () => {
    const { staff, manager, director, annual } = await buildOrg();

    const result = await expandApprovalSteps(prisma, {
      requestType: 'leave',
      requestId: REQ,
      requesterId: staff.id,
      leaveTypeId: annual.id,
      minutes: 2400,
    });

    expect(result.approverIds).toEqual([manager.id, director.id]);
    const steps = await prisma.approvalStep.findMany({
      where: { requestId: REQ },
      orderBy: { stepOrder: 'asc' },
    });
    expect(steps.map((s) => [s.stepOrder, s.status])).toEqual([
      [1, 'pending'],
      [2, 'waiting'],
    ]);
  });

  it('管理鏈中有停用者時跳過往上取', async () => {
    const { staff, manager, director, annual } = await buildOrg();
    await prisma.user.update({ where: { id: manager.id }, data: { status: 'suspended' } });

    const result = await expandApprovalSteps(prisma, {
      requestType: 'leave',
      requestId: REQ,
      requesterId: staff.id,
      leaveTypeId: annual.id,
      minutes: 480,
    });
    expect(result.approverIds).toEqual([director.id]);
  });

  it('層級不足時以最上層在職管理者補足', async () => {
    const { director, admin, annual } = await buildOrg();

    const result = await expandApprovalSteps(prisma, {
      requestType: 'leave',
      requestId: REQ,
      requesterId: director.id,
      leaveTypeId: annual.id,
      minutes: 2400,
    });
    // 總監的鏈只有 CEO 一層，第二關由最上層管理者補足但不重複，因此只有一關
    expect(result.approverIds).toEqual([admin.id]);
  });

  it('無可用簽核人時拒絕送單', async () => {
    const { admin, annual } = await buildOrg();

    await expect(
      expandApprovalSteps(prisma, {
        requestType: 'leave',
        requestId: REQ,
        requesterId: admin.id,
        leaveTypeId: annual.id,
        minutes: 480,
      }),
    ).rejects.toMatchObject({ code: ErrorCode.NO_APPROVER_AVAILABLE } satisfies Partial<AppError>);

    expect(await prisma.approvalStep.count()).toBe(0);
  });
});

describe('簽核規則管理', () => {
  it('管理者可建立規則並列出', async () => {
    const { admin, annual } = await buildOrg();
    const cookies = await loginAs(admin);

    const res = await request(app).post('/api/approval-rules').set('Cookie', cookies).send({
      name: '病假需兩關',
      requestType: 'leave',
      leaveTypeId: annual.id,
      requiredSteps: 2,
    });
    expect(res.status).toBe(201);
    expect(res.body.rule.leaveTypeCode).toBe('annual');

    const list = await request(app).get('/api/approval-rules').set('Cookie', cookies);
    expect(list.body.items.length).toBe(4);
  });

  it('預設規則不可刪除', async () => {
    const { admin } = await buildOrg();
    const cookies = await loginAs(admin);
    const def = await prisma.approvalFlowRule.findFirstOrThrow({ where: { isDefault: true } });

    const res = await request(app)
      .delete('/api/approval-rules/' + def.id)
      .set('Cookie', cookies);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ErrorCode.DEFAULT_APPROVAL_RULE_PROTECTED);
  });

  it('預設規則不可縮小適用範圍，但可改關卡數', async () => {
    const { admin, annual } = await buildOrg();
    const cookies = await loginAs(admin);
    const def = await prisma.approvalFlowRule.findFirstOrThrow({
      where: { isDefault: true, requestType: 'leave' },
    });

    const narrow = await request(app)
      .patch('/api/approval-rules/' + def.id)
      .set('Cookie', cookies)
      .send({ leaveTypeId: annual.id });
    expect(narrow.body.error.code).toBe(ErrorCode.DEFAULT_APPROVAL_RULE_PROTECTED);

    const steps = await request(app)
      .patch('/api/approval-rules/' + def.id)
      .set('Cookie', cookies)
      .send({ requiredSteps: 2 });
    expect(steps.status).toBe(200);
    expect(steps.body.rule.requiredSteps).toBe(2);
  });

  it('非預設規則可刪除', async () => {
    const { admin } = await buildOrg();
    const cookies = await loginAs(admin);
    const rule = await prisma.approvalFlowRule.findFirstOrThrow({ where: { isDefault: false } });
    await request(app)
      .delete('/api/approval-rules/' + rule.id)
      .set('Cookie', cookies)
      .expect(204);
  });
});
