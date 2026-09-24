import request from 'supertest';
import { hashPassword } from '../lib/password';
import { cookieHeader, type TestApp } from './app-fixture';
import { createUser, createWorkSchedule } from './factories';

/**
 * 請假／加班／簽核測試共用的組織夾具：
 * admin(CEO) <- director <- manager <- staff，另有 colleague 與 staff 同層。
 * 含特休假別、預設簽核規則、特休超過三天加簽規則、系統設定，並給 staff 40 小時特休。
 */
export const PASSWORD = 'Passw0rd';
export const taipei = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00+08:00`);

export async function buildLeaveOrg(t: TestApp) {
  const { prisma } = t;
  const schedule = await createWorkSchedule(prisma, { isDefault: true });
  const mk = (o: Record<string, unknown>) =>
    createUser(prisma, { workScheduleId: schedule.id, ...o });

  const admin = await mk({ role: 'admin', name: 'CEO' });
  const director = await mk({ managerId: admin.id, name: '總監' });
  const manager = await mk({ managerId: director.id, name: '經理' });
  const staff = await mk({ managerId: manager.id, name: '組員', hireDate: new Date('2020-01-01') });
  const colleague = await mk({ managerId: manager.id, name: '同事' });

  const annual = await prisma.leaveType.create({ data: { code: 'annual', isSystem: true } });
  const sick = await prisma.leaveType.create({
    data: { code: 'sick', isSystem: true, deductsBalance: false, requiresAttachment: true },
  });
  const marriage = await prisma.leaveType.create({
    data: {
      code: 'marriage',
      isSystem: true,
      deductsBalance: false,
      minimumUnitMinutes: 480,
      requiredDaysInAdvance: 7,
    },
  });
  const compOff = await prisma.leaveType.create({ data: { code: 'comp_off', isSystem: true } });

  await prisma.approvalFlowRule.create({
    data: { name: '預設請假', requestType: 'leave', requiredSteps: 1, isDefault: true },
  });
  await prisma.approvalFlowRule.create({
    data: { name: '預設加班', requestType: 'overtime', requiredSteps: 1, isDefault: true },
  });
  await prisma.approvalFlowRule.create({
    data: { name: '預設補卡', requestType: 'missing_punch', requiredSteps: 1, isDefault: true },
  });
  await prisma.approvalFlowRule.create({
    data: {
      name: '特休長假',
      requestType: 'leave',
      leaveTypeId: annual.id,
      minMinutes: 1441,
      requiredSteps: 2,
    },
  });
  await prisma.systemSettings.create({
    data: { id: 'singleton', deputyRequired: true, deputyRequiredThresholdMinutes: 480 },
  });

  await prisma.leaveBalance.create({
    data: {
      userId: staff.id,
      leaveTypeId: annual.id,
      periodStart: new Date('2026-01-01T00:00:00Z'),
      periodEnd: new Date('2026-12-31T00:00:00Z'),
      expiresAt: new Date('2026-12-31T00:00:00Z'),
      grantedMinutes: 2400,
      source: 'statutory',
    },
  });

  const login = async (u: { id: string; email: string }) => {
    await prisma.user.update({
      where: { id: u.id },
      data: { passwordHash: await hashPassword(PASSWORD) },
    });
    const res = await request(t.app)
      .post('/api/auth/login')
      .send({ email: u.email, password: PASSWORD });
    return cookieHeader(res.headers);
  };

  return {
    schedule,
    admin,
    director,
    manager,
    staff,
    colleague,
    annual,
    sick,
    marriage,
    compOff,
    login,
  };
}
