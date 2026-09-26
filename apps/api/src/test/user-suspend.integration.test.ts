import { ErrorCode } from '@ams/shared';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { hashPassword } from '../lib/password';
import { cookieHeader, createTestApp } from './app-fixture';
import { closeTestPrisma, resetDatabase } from './db';
import { createDepartment, createUser, createWorkSchedule } from './factories';

const { app, prisma } = createTestApp();
const PASSWORD = 'Passw0rd';

async function adminSession() {
  const schedule = await createWorkSchedule(prisma, { isDefault: true });
  const admin = await createUser(prisma, { role: 'admin', workScheduleId: schedule.id });
  await prisma.user.update({
    where: { id: admin.id },
    data: { passwordHash: await hashPassword(PASSWORD) },
  });
  const res = await request(app)
    .post('/api/auth/login')
    .send({ email: admin.email, password: PASSWORD });
  return { admin, schedule, cookies: cookieHeader(res.headers) };
}

beforeEach(async () => {
  await resetDatabase(prisma);
});

afterAll(async () => {
  await closeTestPrisma();
});

describe('停用使用者的牽連檢查', () => {
  it('無牽連時可直接停用', async () => {
    const { schedule, cookies } = await adminSession();
    const user = await createUser(prisma, { workScheduleId: schedule.id });

    const res = await request(app)
      .post('/api/users/' + user.id + '/status')
      .set('Cookie', cookies)
      .send({ status: 'suspended' });

    expect(res.status).toBe(200);
    expect(res.body.user.status).toBe('suspended');
  });

  it('仍有下屬且未指定接手者時被拒，並列出受影響的下屬', async () => {
    const { schedule, cookies } = await adminSession();
    const manager = await createUser(prisma, { workScheduleId: schedule.id, name: '王經理' });
    await createUser(prisma, { workScheduleId: schedule.id, managerId: manager.id, name: '小李' });

    const res = await request(app)
      .post('/api/users/' + manager.id + '/status')
      .set('Cookie', cookies)
      .send({ status: 'suspended' });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe(ErrorCode.USER_HAS_SUBORDINATES);
    expect(res.body.error.params.affected).toContain('小李');
  });

  it('指定接手者後下屬轉移並完成停用', async () => {
    const { admin, schedule, cookies } = await adminSession();
    const manager = await createUser(prisma, { workScheduleId: schedule.id });
    const staff = await createUser(prisma, { workScheduleId: schedule.id, managerId: manager.id });

    const res = await request(app)
      .post('/api/users/' + manager.id + '/status')
      .set('Cookie', cookies)
      .send({ status: 'suspended', subordinateTransferToId: admin.id });

    expect(res.status).toBe(200);
    const reloaded = await prisma.user.findUniqueOrThrow({ where: { id: staff.id } });
    expect(reloaded.managerId).toBe(admin.id);
  });

  it('仍有待簽關卡且未指定接手者時被拒', async () => {
    const { schedule, cookies } = await adminSession();
    const approver = await createUser(prisma, { workScheduleId: schedule.id });
    await prisma.approvalStep.create({
      data: {
        requestType: 'leave',
        requestId: '11111111-1111-4111-8111-111111111111',
        stepOrder: 1,
        approverId: approver.id,
        status: 'pending',
      },
    });

    const res = await request(app)
      .post('/api/users/' + approver.id + '/status')
      .set('Cookie', cookies)
      .send({ status: 'suspended' });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe(ErrorCode.USER_HAS_PENDING_APPROVALS);
    expect(res.body.error.params.count).toBe(1);
  });

  it('指定接手者後待簽關卡改派並完成停用', async () => {
    const { admin, schedule, cookies } = await adminSession();
    const approver = await createUser(prisma, { workScheduleId: schedule.id });
    const step = await prisma.approvalStep.create({
      data: {
        requestType: 'leave',
        requestId: '11111111-1111-4111-8111-111111111111',
        stepOrder: 1,
        approverId: approver.id,
        status: 'pending',
      },
    });

    await request(app)
      .post('/api/users/' + approver.id + '/status')
      .set('Cookie', cookies)
      .send({ status: 'suspended', approvalTransferToId: admin.id })
      .expect(200);

    const reloaded = await prisma.approvalStep.findUniqueOrThrow({ where: { id: step.id } });
    expect(reloaded.approverId).toBe(admin.id);
    expect(reloaded.reassignedFromId).toBe(approver.id);
  });

  it('可預先查詢停用會牽連到的對象', async () => {
    const { schedule, cookies } = await adminSession();
    const manager = await createUser(prisma, { workScheduleId: schedule.id });
    await createUser(prisma, {
      workScheduleId: schedule.id,
      managerId: manager.id,
      name: '下屬甲',
    });

    const res = await request(app)
      .get('/api/users/' + manager.id + '/suspension-blockers')
      .set('Cookie', cookies);

    expect(res.status).toBe(200);
    expect(res.body.subordinates).toHaveLength(1);
    expect(res.body.subordinates[0].name).toBe('下屬甲');
    expect(res.body.pendingApprovals).toHaveLength(0);
  });
});

describe('停用後的效果', () => {
  it('停用系統中唯一的在職管理者時被拒', async () => {
    const { admin, cookies } = await adminSession();

    const res = await request(app)
      .post('/api/users/' + admin.id + '/status')
      .set('Cookie', cookies)
      .send({ status: 'suspended' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ErrorCode.LAST_ADMIN_PROTECTED);
  });

  it('停用後帳號無法登入，且既有工作階段失效', async () => {
    const { schedule, cookies } = await adminSession();
    const user = await createUser(prisma, { workScheduleId: schedule.id });
    await prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: await hashPassword(PASSWORD) },
    });
    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: user.email, password: PASSWORD });
    const userCookies = cookieHeader(login.headers);

    await request(app)
      .post('/api/users/' + user.id + '/status')
      .set('Cookie', cookies)
      .send({ status: 'suspended' })
      .expect(200);

    const relogin = await request(app)
      .post('/api/auth/login')
      .send({ email: user.email, password: PASSWORD });
    expect(relogin.body.error.code).toBe(ErrorCode.ACCOUNT_INACTIVE);

    const refresh = await request(app).post('/api/auth/refresh').set('Cookie', userCookies);
    expect(refresh.status).toBe(401);
  });

  it('停用後歷史紀錄仍完整保留', async () => {
    const { schedule, cookies } = await adminSession();
    const dept = await createDepartment(prisma);
    const user = await createUser(prisma, { workScheduleId: schedule.id, departmentId: dept.id });
    await prisma.attendanceRecord.create({
      data: {
        userId: user.id,
        workDate: new Date('2026-03-02'),
        status: 'normal',
        workMinutes: 480,
      },
    });

    await request(app)
      .post('/api/users/' + user.id + '/status')
      .set('Cookie', cookies)
      // 離職狀態必須一併提供離職日，否則人數與離職率無從回推
      .send({ status: 'resigned', terminationDate: '2026-03-31' })
      .expect(200);

    expect(await prisma.attendanceRecord.count({ where: { userId: user.id } })).toBe(1);
    expect(await prisma.user.count({ where: { id: user.id } })).toBe(1);
  });

  it('產生含狀態變更前後值的稽核紀錄', async () => {
    const { schedule, cookies } = await adminSession();
    const user = await createUser(prisma, { workScheduleId: schedule.id });

    await request(app)
      .post('/api/users/' + user.id + '/status')
      .set('Cookie', cookies)
      .send({ status: 'suspended', reason: '留職停薪' })
      .expect(200);

    const log = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: user.id, action: 'user_suspended' },
    });
    expect(log.reason).toBe('留職停薪');
    // 離職日一併入帳，日後追查某人何時離職不必再翻使用者現況
    expect(log.before).toEqual({ status: 'active', terminationDate: null });
    expect(log.after).toEqual({ status: 'suspended', terminationDate: null });
  });
});
