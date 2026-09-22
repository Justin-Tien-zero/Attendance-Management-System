import { Role } from '@ams/shared';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  canAccessUser,
  getSubordinateIds,
  getVisibleUserIds,
  isInManagementChain,
} from '../modules/users/visibility.service';
import { closeTestPrisma, getTestPrisma, resetDatabase } from './db';
import { createUser, createWorkSchedule } from './factories';

const prisma = getTestPrisma();

/**
 * 建立一條管理鏈：ceo -> director -> manager -> staff，
 * 以及一位與此鏈無關的 outsider。
 */
async function buildOrg() {
  const schedule = await createWorkSchedule(prisma);
  const opts = { workScheduleId: schedule.id };

  const ceo = await createUser(prisma, { ...opts, name: 'CEO' });
  const director = await createUser(prisma, { ...opts, name: '總監', managerId: ceo.id });
  const manager = await createUser(prisma, { ...opts, name: '經理', managerId: director.id });
  const staff = await createUser(prisma, { ...opts, name: '組員', managerId: manager.id });
  const outsider = await createUser(prisma, { ...opts, name: '他部門同事' });
  const admin = await createUser(prisma, { ...opts, name: '管理員', role: 'admin' });

  return { ceo, director, manager, staff, outsider, admin };
}

beforeEach(async () => {
  await resetDatabase(prisma);
});

afterAll(async () => {
  await closeTestPrisma();
});

describe('管理鏈判定', () => {
  it('直屬主管位於下屬的管理鏈上層', async () => {
    const { manager, staff } = await buildOrg();
    expect(await isInManagementChain(prisma, manager.id, staff.id)).toBe(true);
  });

  it('間接主管同樣位於管理鏈上層（不限直屬一層）', async () => {
    const { ceo, director, staff } = await buildOrg();
    expect(await isInManagementChain(prisma, director.id, staff.id)).toBe(true);
    expect(await isInManagementChain(prisma, ceo.id, staff.id)).toBe(true);
  });

  it('無管理關係者不在管理鏈上', async () => {
    const { outsider, staff } = await buildOrg();
    expect(await isInManagementChain(prisma, outsider.id, staff.id)).toBe(false);
  });

  it('關係是單向的：下屬不在主管的管理鏈上層', async () => {
    const { manager, staff } = await buildOrg();
    expect(await isInManagementChain(prisma, staff.id, manager.id)).toBe(false);
  });

  it('自己不算在自己的管理鏈上層', async () => {
    const { staff } = await buildOrg();
    expect(await isInManagementChain(prisma, staff.id, staff.id)).toBe(false);
  });
});

describe('可視範圍', () => {
  it('管理者可存取所有人', async () => {
    const { admin, staff, outsider } = await buildOrg();
    const actor = { userId: admin.id, role: Role.ADMIN };

    expect(await canAccessUser(prisma, actor, staff.id)).toBe(true);
    expect(await canAccessUser(prisma, actor, outsider.id)).toBe(true);
  });

  it('任何人可存取自己', async () => {
    const { staff } = await buildOrg();
    const actor = { userId: staff.id, role: Role.EMPLOYEE };
    expect(await canAccessUser(prisma, actor, staff.id)).toBe(true);
  });

  it('主管可存取直屬與間接下屬', async () => {
    const { ceo, manager, staff } = await buildOrg();

    expect(await canAccessUser(prisma, { userId: manager.id, role: Role.EMPLOYEE }, staff.id)).toBe(
      true,
    );
    expect(await canAccessUser(prisma, { userId: ceo.id, role: Role.EMPLOYEE }, staff.id)).toBe(
      true,
    );
  });

  it('一般使用者不可存取無管理關係的同事', async () => {
    const { staff, outsider } = await buildOrg();
    expect(
      await canAccessUser(prisma, { userId: staff.id, role: Role.EMPLOYEE }, outsider.id),
    ).toBe(false);
  });

  it('下屬不可存取主管的資料', async () => {
    const { manager, staff } = await buildOrg();
    expect(await canAccessUser(prisma, { userId: staff.id, role: Role.EMPLOYEE }, manager.id)).toBe(
      false,
    );
  });
});

describe('下屬清單', () => {
  it('遞迴取得管理鏈下層的所有人', async () => {
    const { ceo, director, manager, staff } = await buildOrg();
    const ids = await getSubordinateIds(prisma, ceo.id);

    expect(ids.sort()).toEqual([director.id, manager.id, staff.id].sort());
  });

  it('沒有下屬時回傳空陣列', async () => {
    const { staff } = await buildOrg();
    expect(await getSubordinateIds(prisma, staff.id)).toEqual([]);
  });

  it('管理者的可視清單為 null，代表不設限', async () => {
    const { admin } = await buildOrg();
    expect(await getVisibleUserIds(prisma, { userId: admin.id, role: Role.ADMIN })).toBeNull();
  });

  it('一般使用者的可視清單為自己加上所有下屬', async () => {
    const { director, manager, staff } = await buildOrg();
    const ids = await getVisibleUserIds(prisma, { userId: director.id, role: Role.EMPLOYEE });

    expect(ids?.sort()).toEqual([director.id, manager.id, staff.id].sort());
  });

  it('無下屬的一般使用者只看得到自己', async () => {
    const { outsider } = await buildOrg();
    const ids = await getVisibleUserIds(prisma, { userId: outsider.id, role: Role.EMPLOYEE });
    expect(ids).toEqual([outsider.id]);
  });
});
