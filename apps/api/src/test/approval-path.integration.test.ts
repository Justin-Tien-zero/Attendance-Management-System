import { ApprovalPathSource } from '@ams/shared';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApprovalOrg } from './approval-fixture';
import { createTestApp } from './app-fixture';
import { closeTestPrisma, resetDatabase } from './db';
import { createDepartment } from './factories';

/**
 * 依部門簽核路徑展開關卡。
 *
 * 既有的簽核測試涵蓋「未設定路徑時走管理鏈」的行為，這裡只測路徑本身，
 * 以及路徑與管理鏈之間的切換。
 */

const t = createTestApp();
const { prisma } = t;

beforeEach(async () => {
  await resetDatabase(prisma);
});

afterAll(async () => {
  await closeTestPrisma();
});

/** 在既有組織上加一層部門：產線一課 → 製造處 → 總廠，主管分別是經理／總監／管理者。 */
async function withDepartments() {
  const org = await buildApprovalOrg(t);
  const plant = await createDepartment(prisma, { name: '總廠' });
  const mfg = await createDepartment(prisma, { name: '製造處', parentId: plant.id });
  const line = await createDepartment(prisma, { name: '產線一課', parentId: mfg.id });

  await prisma.department.update({ where: { id: line.id }, data: { managerId: org.manager.id } });
  await prisma.department.update({ where: { id: mfg.id }, data: { managerId: org.director.id } });
  await prisma.department.update({ where: { id: plant.id }, data: { managerId: org.admin.id } });
  await prisma.user.update({ where: { id: org.staff.id }, data: { departmentId: line.id } });

  const setPath = (owner: { departmentId?: string; userId?: string }, deptIds: string[]) =>
    prisma.approvalPathStep.createMany({
      data: deptIds.map((id, i) => ({ ...owner, stepOrder: i + 1, approverDepartmentId: id })),
    });

  return { ...org, plant, mfg, line, setPath };
}

describe('部門簽核路徑', () => {
  it('依路徑指定的部門主管展開關卡，並記錄來源', async () => {
    const org = await withDepartments();
    await org.setPath({ departmentId: org.line.id }, [org.line.id, org.mfg.id]);

    const id = await org.submitLeave(5); // 兩關
    expect((await org.stepOf(id, 1)).approverId).toBe(org.manager.id);
    expect((await org.stepOf(id, 2)).approverId).toBe(org.director.id);
    expect((await org.stepOf(id, 1)).pathSource).toBe(ApprovalPathSource.DEPARTMENT_PATH);
  });

  it('規則要求的關卡數少於路徑長度時只展開前幾關', async () => {
    const org = await withDepartments();
    await org.setPath({ departmentId: org.line.id }, [org.line.id, org.mfg.id, org.plant.id]);

    const id = await org.submitLeave(); // 一天：一關
    const steps = await prisma.approvalStep.findMany({ where: { requestId: id } });
    expect(steps).toHaveLength(1);
    expect(steps[0]!.approverId).toBe(org.manager.id);
  });

  it('關卡數多於路徑長度時沿組織階層往上補足', async () => {
    const org = await withDepartments();
    await org.setPath({ departmentId: org.line.id }, [org.line.id]);

    const id = await org.submitLeave(5); // 兩關，路徑只有一關
    expect((await org.stepOf(id, 1)).approverId).toBe(org.manager.id);
    // 往上取製造處的主管
    expect((await org.stepOf(id, 2)).approverId).toBe(org.director.id);
  });

  it('路徑上的部門未設定主管時跳過該關', async () => {
    const org = await withDepartments();
    await prisma.department.update({ where: { id: org.line.id }, data: { managerId: null } });
    await org.setPath({ departmentId: org.line.id }, [org.line.id, org.mfg.id]);

    const id = await org.submitLeave();
    expect((await org.stepOf(id, 1)).approverId).toBe(org.director.id);
  });

  it('更換部門主管只影響此後的單據，不改變在途單據', async () => {
    const org = await withDepartments();
    await org.setPath({ departmentId: org.line.id }, [org.line.id]);

    const before = await org.submitLeave();
    expect((await org.stepOf(before, 1)).approverId).toBe(org.manager.id);

    await prisma.department.update({
      where: { id: org.line.id },
      data: { managerId: org.director.id },
    });

    const after = await org.submitLeave(1, { startDate: '2027-04-01' });
    expect((await org.stepOf(after, 1)).approverId).toBe(org.director.id);
    // 在途單據維持原簽核人
    expect((await org.stepOf(before, 1)).approverId).toBe(org.manager.id);
  });

  it('未設定路徑時回退為管理鏈，來源記為管理鏈', async () => {
    const org = await withDepartments();
    // 不設定任何路徑

    const id = await org.submitLeave(5);
    expect((await org.stepOf(id, 1)).approverId).toBe(org.manager.id);
    expect((await org.stepOf(id, 2)).approverId).toBe(org.director.id);
    expect((await org.stepOf(id, 1)).pathSource).toBe(ApprovalPathSource.MANAGER_CHAIN);
  });
});

describe('員工客製化簽核路徑', () => {
  it('完全取代部門路徑', async () => {
    const org = await withDepartments();
    await org.setPath({ departmentId: org.line.id }, [org.line.id, org.mfg.id]);
    // 客製化路徑直接跳到總廠
    await org.setPath({ userId: org.staff.id }, [org.plant.id]);

    const id = await org.submitLeave();
    expect((await org.stepOf(id, 1)).approverId).toBe(org.admin.id);
    expect((await org.stepOf(id, 1)).pathSource).toBe(ApprovalPathSource.USER_PATH);
  });

  it('移除後回復適用部門路徑', async () => {
    const org = await withDepartments();
    await org.setPath({ departmentId: org.line.id }, [org.line.id]);
    await org.setPath({ userId: org.staff.id }, [org.plant.id]);

    const custom = await org.submitLeave();
    expect((await org.stepOf(custom, 1)).approverId).toBe(org.admin.id);

    await prisma.approvalPathStep.deleteMany({ where: { userId: org.staff.id } });

    const back = await org.submitLeave(1, { startDate: '2027-04-01' });
    expect((await org.stepOf(back, 1)).approverId).toBe(org.manager.id);
    expect((await org.stepOf(back, 1)).pathSource).toBe(ApprovalPathSource.DEPARTMENT_PATH);
  });

  it('員工更換部門後客製化路徑仍然適用', async () => {
    const org = await withDepartments();
    await org.setPath({ userId: org.staff.id }, [org.plant.id]);
    await prisma.user.update({
      where: { id: org.staff.id },
      data: { departmentId: org.mfg.id },
    });

    const id = await org.submitLeave();
    expect((await org.stepOf(id, 1)).approverId).toBe(org.admin.id);
    expect((await org.stepOf(id, 1)).pathSource).toBe(ApprovalPathSource.USER_PATH);
  });
});
