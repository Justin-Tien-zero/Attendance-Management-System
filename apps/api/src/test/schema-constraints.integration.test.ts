import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { closeTestPrisma, getTestPrisma, resetDatabase } from './db';
import {
  createDepartment,
  createShiftAssignment,
  createUser,
  createWorkSchedule,
  grantShiftEditor,
} from './factories';

const prisma = getTestPrisma();

beforeEach(async () => {
  await resetDatabase(prisma);
});

afterAll(async () => {
  await closeTestPrisma();
});

async function createLeaveType(code = 'annual') {
  return prisma.leaveType.create({ data: { code, isSystem: true } });
}

async function createBalance(
  userId: string,
  leaveTypeId: string,
  overrides: Partial<{
    grantedMinutes: number;
    usedMinutes: number;
    source: string;
    periodStart: Date;
  }> = {},
) {
  return prisma.leaveBalance.create({
    data: {
      userId,
      leaveTypeId,
      periodStart: overrides.periodStart ?? new Date('2026-01-01'),
      periodEnd: new Date('2026-12-31'),
      expiresAt: new Date('2026-12-31'),
      grantedMinutes: overrides.grantedMinutes ?? 2400,
      usedMinutes: overrides.usedMinutes ?? 0,
      source: overrides.source ?? 'statutory',
    },
  });
}

describe('額度的不變量', () => {
  it('已使用時數不得為負', async () => {
    const user = await createUser(prisma);
    const type = await createLeaveType();
    await expect(createBalance(user.id, type.id, { usedMinutes: -1 })).rejects.toThrow();
  });

  it('已使用時數不得超過核給時數', async () => {
    const user = await createUser(prisma);
    const type = await createLeaveType();
    await expect(
      createBalance(user.id, type.id, { grantedMinutes: 480, usedMinutes: 481 }),
    ).rejects.toThrow();
  });

  it('已使用時數等於核給時數是允許的（全數用完）', async () => {
    const user = await createUser(prisma);
    const type = await createLeaveType();
    const balance = await createBalance(user.id, type.id, {
      grantedMinutes: 480,
      usedMinutes: 480,
    });
    expect(balance.usedMinutes).toBe(480);
  });

  it('更新導致超扣時同樣被資料庫拒絕', async () => {
    const user = await createUser(prisma);
    const type = await createLeaveType();
    const balance = await createBalance(user.id, type.id, { grantedMinutes: 480 });

    await expect(
      prisma.leaveBalance.update({ where: { id: balance.id }, data: { usedMinutes: 600 } }),
    ).rejects.toThrow();
  });

  it('同一使用者同一假別同一期間只能有一筆法定核給', async () => {
    const user = await createUser(prisma);
    const type = await createLeaveType();
    const period = new Date('2026-01-01');

    await createBalance(user.id, type.id, { source: 'statutory', periodStart: period });
    await expect(
      createBalance(user.id, type.id, { source: 'statutory', periodStart: period }),
    ).rejects.toThrow();
  });

  it('人工調整與加班轉入不受法定核給的唯一限制', async () => {
    const user = await createUser(prisma);
    const type = await createLeaveType();
    const period = new Date('2026-01-01');

    await createBalance(user.id, type.id, { source: 'statutory', periodStart: period });
    await createBalance(user.id, type.id, { source: 'manual', periodStart: period });
    await createBalance(user.id, type.id, { source: 'manual', periodStart: period });

    expect(await prisma.leaveBalance.count()).toBe(3);
  });
});

describe('班表的不變量', () => {
  it('全系統只能有一份預設班表', async () => {
    await createWorkSchedule(prisma, { isDefault: true });
    await expect(createWorkSchedule(prisma, { isDefault: true })).rejects.toThrow();
  });

  it('非預設班表可以有多份', async () => {
    await createWorkSchedule(prisma, { isDefault: true });
    await createWorkSchedule(prisma, { isDefault: false });
    await createWorkSchedule(prisma, { isDefault: false });
    expect(await prisma.workSchedule.count()).toBe(3);
  });

  it('時刻必須落在一日之內', async () => {
    await expect(createWorkSchedule(prisma, { startMinute: 1440 })).rejects.toThrow();
    await expect(createWorkSchedule(prisma, { endMinute: -1 })).rejects.toThrow();
  });
});

describe('組織關係的不變量', () => {
  it('使用者不得將自己設為自己的直屬主管', async () => {
    const user = await createUser(prisma);
    await expect(
      prisma.user.update({ where: { id: user.id }, data: { managerId: user.id } }),
    ).rejects.toThrow();
  });

  it('部門不得將自己設為自己的上層', async () => {
    const dept = await createDepartment(prisma);
    await expect(
      prisma.department.update({ where: { id: dept.id }, data: { parentId: dept.id } }),
    ).rejects.toThrow();
  });
});

describe('單據的不變量', () => {
  it('請假的結束時間必須晚於起始時間', async () => {
    const user = await createUser(prisma);
    const type = await createLeaveType();
    await expect(
      prisma.leaveRequest.create({
        data: {
          userId: user.id,
          leaveTypeId: type.id,
          startAt: new Date('2026-03-02T10:00:00Z'),
          endAt: new Date('2026-03-02T09:00:00Z'),
          totalMinutes: 60,
          reason: '測試',
          status: 'pending',
        },
      }),
    ).rejects.toThrow();
  });

  it('請假的代理人不得為申請人本人', async () => {
    const user = await createUser(prisma);
    const type = await createLeaveType();
    await expect(
      prisma.leaveRequest.create({
        data: {
          userId: user.id,
          leaveTypeId: type.id,
          startAt: new Date('2026-03-02T01:00:00Z'),
          endAt: new Date('2026-03-02T09:00:00Z'),
          totalMinutes: 480,
          reason: '測試',
          status: 'pending',
          deputyId: user.id,
          deputyStatus: 'pending',
        },
      }),
    ).rejects.toThrow();
  });

  it('加班核准時數不得超過申請時數', async () => {
    const user = await createUser(prisma);
    await expect(
      prisma.overtimeRequest.create({
        data: {
          userId: user.id,
          workDate: new Date('2026-03-02'),
          startAt: new Date('2026-03-02T10:30:00Z'),
          endAt: new Date('2026-03-02T13:30:00Z'),
          requestedMinutes: 180,
          approvedMinutes: 240,
          compensationType: 'comp_off',
          reason: '趕專案',
          status: 'approved',
        },
      }),
    ).rejects.toThrow();
  });

  it('加班核准時數小於申請時數是允許的', async () => {
    const user = await createUser(prisma);
    const record = await prisma.overtimeRequest.create({
      data: {
        userId: user.id,
        workDate: new Date('2026-03-02'),
        startAt: new Date('2026-03-02T10:30:00Z'),
        endAt: new Date('2026-03-02T13:30:00Z'),
        requestedMinutes: 180,
        approvedMinutes: 120,
        compensationType: 'comp_off',
        reason: '趕專案',
        status: 'approved',
      },
    });
    expect(record.approvedMinutes).toBe(120);
  });
});

describe('簽核的不變量', () => {
  it('同一單據的關卡序號不可重複', async () => {
    const approver = await createUser(prisma);
    const requestId = '11111111-1111-4111-8111-111111111111';

    await prisma.approvalStep.create({
      data: {
        requestType: 'leave',
        requestId,
        stepOrder: 1,
        approverId: approver.id,
        status: 'pending',
      },
    });

    await expect(
      prisma.approvalStep.create({
        data: {
          requestType: 'leave',
          requestId,
          stepOrder: 1,
          approverId: approver.id,
          status: 'waiting',
        },
      }),
    ).rejects.toThrow();
  });

  it('每種單據類型只能有一條預設簽核規則', async () => {
    await prisma.approvalFlowRule.create({
      data: { name: '預設請假', requestType: 'leave', requiredSteps: 1, isDefault: true },
    });
    await expect(
      prisma.approvalFlowRule.create({
        data: { name: '重複預設', requestType: 'leave', requiredSteps: 2, isDefault: true },
      }),
    ).rejects.toThrow();

    // 不同單據類型不受影響
    const overtimeRule = await prisma.approvalFlowRule.create({
      data: { name: '預設加班', requestType: 'overtime', requiredSteps: 1, isDefault: true },
    });
    expect(overtimeRule.isDefault).toBe(true);
  });
});

describe('系統設定的不變量', () => {
  it('只允許固定的單列識別碼', async () => {
    await expect(prisma.systemSettings.create({ data: { id: 'another-row' } })).rejects.toThrow();

    const settings = await prisma.systemSettings.create({ data: {} });
    expect(settings.id).toBe('singleton');
  });
});

describe('逐日調班與換班規則的資料庫保護', () => {
  it('同一使用者同一日期只能有一筆調班', async () => {
    const schedule = await createWorkSchedule(prisma);
    const user = await createUser(prisma);
    await createShiftAssignment(prisma, user.id, '2026-12-01', schedule.id);
    await expect(
      createShiftAssignment(prisma, user.id, '2026-12-01', schedule.id),
    ).rejects.toThrow();
    // 不同日期不受影響
    await expect(
      createShiftAssignment(prisma, user.id, '2026-12-02', schedule.id),
    ).resolves.toBeTruthy();
  });

  it('被調班引用的班表在資料庫層無法刪除', async () => {
    const schedule = await createWorkSchedule(prisma);
    const user = await createUser(prisma);
    await createShiftAssignment(prisma, user.id, '2026-11-01', schedule.id);
    await expect(prisma.workSchedule.delete({ where: { id: schedule.id } })).rejects.toThrow();
  });

  it('被換班禁止組合引用的班表在資料庫層無法刪除', async () => {
    const c = await createWorkSchedule(prisma, { code: 'C' });
    const a = await createWorkSchedule(prisma, { code: 'A' });
    await prisma.shiftTransitionRule.create({
      data: { fromScheduleId: c.id, toScheduleId: a.id },
    });
    await expect(prisma.workSchedule.delete({ where: { id: c.id } })).rejects.toThrow();
    await expect(prisma.workSchedule.delete({ where: { id: a.id } })).rejects.toThrow();
  });

  it('同一組換班禁止組合不可重複', async () => {
    const c = await createWorkSchedule(prisma, { code: 'C' });
    const a = await createWorkSchedule(prisma, { code: 'A' });
    await prisma.shiftTransitionRule.create({ data: { fromScheduleId: c.id, toScheduleId: a.id } });
    await expect(
      prisma.shiftTransitionRule.create({ data: { fromScheduleId: c.id, toScheduleId: a.id } }),
    ).rejects.toThrow();
  });

  it('刪除使用者時一併刪除其調班與調班授權', async () => {
    const schedule = await createWorkSchedule(prisma);
    const dept = await createDepartment(prisma);
    const user = await createUser(prisma, { workScheduleId: schedule.id });
    await createShiftAssignment(prisma, user.id, '2026-12-01', schedule.id);
    await grantShiftEditor(prisma, user.id, [dept.id]);

    await prisma.user.delete({ where: { id: user.id } });

    expect(await prisma.dailyShiftAssignment.count()).toBe(0);
    expect(await prisma.shiftEditorDepartment.count()).toBe(0);
  });
});
