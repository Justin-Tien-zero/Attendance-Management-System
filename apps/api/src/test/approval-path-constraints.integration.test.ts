import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from './app-fixture';
import { closeTestPrisma, resetDatabase } from './db';
import { createDepartment, createUser, createWorkSchedule } from './factories';

/**
 * 簽核路徑關卡在資料庫層的保護。
 *
 * 這些條件寫在手寫 SQL 的約束裡，Prisma schema 表達不出來，因此只能由資料庫
 * 本身證明它們生效——應用層的驗證另有測試，但那擋不住繞過應用層的寫入。
 */

const { prisma } = createTestApp();

beforeEach(async () => {
  await resetDatabase(prisma);
});

afterAll(async () => {
  await closeTestPrisma();
});

async function fixture() {
  const schedule = await createWorkSchedule(prisma);
  const owner = await createDepartment(prisma, { name: '產線一課' });
  const approver = await createDepartment(prisma, { name: '製造處' });
  const user = await createUser(prisma, { workScheduleId: schedule.id });
  return { owner, approver, user };
}

describe('簽核路徑關卡的資料庫約束', () => {
  it('擁有者為部門時可寫入', async () => {
    const { owner, approver } = await fixture();
    const row = await prisma.approvalPathStep.create({
      data: { departmentId: owner.id, stepOrder: 1, approverDepartmentId: approver.id },
    });
    expect(row.departmentId).toBe(owner.id);
    expect(row.userId).toBeNull();
  });

  it('擁有者為員工時可寫入', async () => {
    const { approver, user } = await fixture();
    const row = await prisma.approvalPathStep.create({
      data: { userId: user.id, stepOrder: 1, approverDepartmentId: approver.id },
    });
    expect(row.userId).toBe(user.id);
    expect(row.departmentId).toBeNull();
  });

  it('兩個擁有者欄位皆為空時被拒絕', async () => {
    const { approver } = await fixture();
    await expect(
      prisma.approvalPathStep.create({
        data: { stepOrder: 1, approverDepartmentId: approver.id },
      }),
    ).rejects.toThrow();
  });

  it('兩個擁有者欄位同時有值時被拒絕', async () => {
    const { owner, approver, user } = await fixture();
    await expect(
      prisma.approvalPathStep.create({
        data: {
          departmentId: owner.id,
          userId: user.id,
          stepOrder: 1,
          approverDepartmentId: approver.id,
        },
      }),
    ).rejects.toThrow();
  });

  it('同一部門的 stepOrder 不可重複', async () => {
    const { owner, approver } = await fixture();
    await prisma.approvalPathStep.create({
      data: { departmentId: owner.id, stepOrder: 1, approverDepartmentId: approver.id },
    });
    await expect(
      prisma.approvalPathStep.create({
        data: { departmentId: owner.id, stepOrder: 1, approverDepartmentId: owner.id },
      }),
    ).rejects.toThrow();
  });

  it('同一員工的 stepOrder 不可重複', async () => {
    const { owner, approver, user } = await fixture();
    await prisma.approvalPathStep.create({
      data: { userId: user.id, stepOrder: 1, approverDepartmentId: approver.id },
    });
    await expect(
      prisma.approvalPathStep.create({
        data: { userId: user.id, stepOrder: 1, approverDepartmentId: owner.id },
      }),
    ).rejects.toThrow();
  });

  it('不同擁有者可各自使用相同的 stepOrder', async () => {
    const { owner, approver, user } = await fixture();
    await prisma.approvalPathStep.create({
      data: { departmentId: owner.id, stepOrder: 1, approverDepartmentId: approver.id },
    });
    const forUser = await prisma.approvalPathStep.create({
      data: { userId: user.id, stepOrder: 1, approverDepartmentId: approver.id },
    });
    expect(forUser.stepOrder).toBe(1);
  });

  it('刪除擁有者部門時連帶刪除其路徑', async () => {
    const { owner, approver } = await fixture();
    await prisma.approvalPathStep.create({
      data: { departmentId: owner.id, stepOrder: 1, approverDepartmentId: approver.id },
    });
    await prisma.department.delete({ where: { id: owner.id } });
    expect(await prisma.approvalPathStep.count()).toBe(0);
  });

  it('被路徑引用的部門不可刪除', async () => {
    const { owner, approver } = await fixture();
    await prisma.approvalPathStep.create({
      data: { departmentId: owner.id, stepOrder: 1, approverDepartmentId: approver.id },
    });
    // 引用關係以 Restrict 保護：被當成簽核關卡的部門不能無聲消失
    await expect(prisma.department.delete({ where: { id: approver.id } })).rejects.toThrow();
  });
});
