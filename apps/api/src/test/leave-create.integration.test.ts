import { ErrorCode } from '@ams/shared';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from './app-fixture';
import { closeTestPrisma, resetDatabase } from './db';
import { buildLeaveOrg } from './leave-fixture';

const t = createTestApp();
const { app, prisma } = t;

// 未來的一週：2027-03-01（週一）起
const MON = '2027-03-01';
const FRI = '2027-03-05';
const NEXT_MON = '2027-03-08';

beforeEach(async () => {
  await resetDatabase(prisma);
});

afterAll(async () => {
  await closeTestPrisma();
});

describe('建立請假單', () => {
  it('合法假單建立成功並展開簽核關卡', async () => {
    const org = await buildLeaveOrg(t);
    const cookies = await org.login(org.staff);

    const res = await request(app).post('/api/leaves').set('Cookie', cookies).send({
      leaveTypeId: org.annual.id,
      unit: 'full_day',
      startDate: MON,
      reason: '家中有事',
    });

    expect(res.status).toBe(201);
    expect(res.body.request.status).toBe('pending');
    expect(res.body.request.totalMinutes).toBe(480);
    expect(res.body.request.leaveTypeCode).toBe('annual');

    const steps = await prisma.approvalStep.findMany({ where: { requestId: res.body.request.id } });
    expect(steps).toHaveLength(1);
    expect(steps[0]?.approverId).toBe(org.manager.id);
  });

  it('跨週末的假單只計入工作日', async () => {
    const org = await buildLeaveOrg(t);
    const cookies = await org.login(org.staff);

    const res = await request(app).post('/api/leaves').set('Cookie', cookies).send({
      leaveTypeId: org.annual.id,
      unit: 'full_day',
      startDate: FRI,
      endDate: NEXT_MON,
      reason: '連假',
      deputyId: org.colleague.id,
    });
    expect(res.status).toBe(201);
    expect(res.body.request.totalMinutes).toBe(960);
  });

  it('起訖時間顛倒被拒', async () => {
    const org = await buildLeaveOrg(t);
    const cookies = await org.login(org.staff);
    const res = await request(app).post('/api/leaves').set('Cookie', cookies).send({
      leaveTypeId: org.annual.id,
      unit: 'hourly',
      startDate: MON,
      startTime: '18:00',
      endTime: '09:00',
      reason: 'x',
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ErrorCode.VALIDATION_FAILED);
  });

  it('區間全為非工作日時時數為零被拒', async () => {
    const org = await buildLeaveOrg(t);
    const cookies = await org.login(org.staff);
    const res = await request(app).post('/api/leaves').set('Cookie', cookies).send({
      leaveTypeId: org.annual.id,
      unit: 'full_day',
      startDate: '2027-03-06',
      endDate: '2027-03-07',
      reason: '週末',
    });
    expect(res.body.error.code).toBe(ErrorCode.ZERO_LEAVE_DURATION);
  });

  it('不符最小時數單位被拒', async () => {
    const org = await buildLeaveOrg(t);
    const cookies = await org.login(org.staff);
    // 婚假最小單位 8 小時，申請 4 小時；用管理者代建以避開提前天數限制
    const adminCookies = await org.login(org.admin);
    const res = await request(app).post('/api/leaves/for-user').set('Cookie', adminCookies).send({
      userId: org.staff.id,
      leaveTypeId: org.marriage.id,
      unit: 'hourly',
      startDate: MON,
      startTime: '09:00',
      endTime: '13:00',
      reason: 'x',
      adminReason: '測試',
    });
    expect(res.body.error.code).toBe(ErrorCode.BELOW_MINIMUM_UNIT);
    expect(res.body.error.params.minimumUnitMinutes).toBe(480);
    void cookies;
  });

  it('未達提前申請天數被拒', async () => {
    const org = await buildLeaveOrg(t);
    const cookies = await org.login(org.staff);
    const tomorrow = new Date(Date.now() + 24 * 60 * 60_000).toISOString().slice(0, 10);
    const res = await request(app).post('/api/leaves').set('Cookie', cookies).send({
      leaveTypeId: org.marriage.id,
      unit: 'full_day',
      startDate: tomorrow,
      reason: '結婚',
    });
    // 明天可能是週末（時數為零）或工作日（提前天數不足），兩者皆為拒絕
    expect([ErrorCode.INSUFFICIENT_ADVANCE_NOTICE, ErrorCode.ZERO_LEAVE_DURATION]).toContain(
      res.body.error.code,
    );
  });

  it('需附件的假別未上傳被拒', async () => {
    const org = await buildLeaveOrg(t);
    const cookies = await org.login(org.staff);
    const res = await request(app).post('/api/leaves').set('Cookie', cookies).send({
      leaveTypeId: org.sick.id,
      unit: 'full_day',
      startDate: MON,
      reason: '看診',
    });
    expect(res.body.error.code).toBe(ErrorCode.ATTACHMENT_REQUIRED);
  });

  it('管理者代建可略過提前天數限制並標記為代建', async () => {
    const org = await buildLeaveOrg(t);
    const adminCookies = await org.login(org.admin);
    const res = await request(app).post('/api/leaves/for-user').set('Cookie', adminCookies).send({
      userId: org.staff.id,
      leaveTypeId: org.marriage.id,
      unit: 'full_day',
      startDate: MON,
      reason: '結婚',
      adminReason: '補登',
    });
    expect(res.status).toBe(201);
    expect(res.body.request.createdByAdminId).toBe(org.admin.id);
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'leave_created_by_admin' },
    });
    expect(audit.reason).toBe('補登');
  });
});
