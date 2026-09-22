import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { closeTestPrisma, getTestPrisma, resetDatabase } from './db';
import { createDepartment, createUser, createWorkSchedule } from './factories';

const prisma = getTestPrisma();

beforeEach(async () => {
  await resetDatabase(prisma);
});

afterAll(async () => {
  await closeTestPrisma();
});

describe('組織與身分資料模型', () => {
  it('電子郵件唯一性由資料庫保證', async () => {
    await createUser(prisma, { email: 'dup@example.com' });
    await expect(createUser(prisma, { email: 'dup@example.com' })).rejects.toThrow();
  });

  it('員工編號唯一性由資料庫保證', async () => {
    await createUser(prisma, { employeeNo: 'E99999' });
    await expect(createUser(prisma, { employeeNo: 'E99999' })).rejects.toThrow();
  });

  it('部門可形成自參照階層', async () => {
    const parent = await createDepartment(prisma, { name: '技術部' });
    const child = await createDepartment(prisma, { name: '後端組', parentId: parent.id });

    const loaded = await prisma.department.findUniqueOrThrow({
      where: { id: parent.id },
      include: { children: true },
    });
    expect(loaded.children.map((c) => c.id)).toEqual([child.id]);
  });

  it('使用者可形成自參照的管理鏈', async () => {
    const boss = await createUser(prisma, { name: '主管' });
    const staff = await createUser(prisma, { name: '下屬', managerId: boss.id });

    const loaded = await prisma.user.findUniqueOrThrow({
      where: { id: boss.id },
      include: { subordinates: true },
    });
    expect(loaded.subordinates.map((s) => s.id)).toEqual([staff.id]);

    const withManager = await prisma.user.findUniqueOrThrow({
      where: { id: staff.id },
      include: { manager: true },
    });
    expect(withManager.manager?.name).toBe('主管');
  });

  it('刪除主管時下屬的 managerId 設為 null 而非連帶刪除', async () => {
    const boss = await createUser(prisma);
    const staff = await createUser(prisma, { managerId: boss.id });

    await prisma.user.delete({ where: { id: boss.id } });

    const loaded = await prisma.user.findUniqueOrThrow({ where: { id: staff.id } });
    expect(loaded.managerId).toBeNull();
  });

  it('仍有子部門的部門不可刪除（Restrict）', async () => {
    const parent = await createDepartment(prisma);
    await createDepartment(prisma, { parentId: parent.id });
    await expect(prisma.department.delete({ where: { id: parent.id } })).rejects.toThrow();
  });

  it('新建使用者預設為必須更改密碼', async () => {
    const schedule = await createWorkSchedule(prisma);
    const user = await prisma.user.create({
      data: {
        email: 'defaults@example.com',
        employeeNo: 'E00001',
        name: '預設值測試',
        passwordHash: 'hash',
        hireDate: new Date('2024-01-01'),
        workScheduleId: schedule.id,
      },
    });
    expect(user.mustChangePassword).toBe(true);
    expect(user.role).toBe('employee');
    expect(user.status).toBe('active');
    expect(user.locale).toBe('zh-TW');
    expect(user.failedLoginAttempts).toBe(0);
  });

  it('續期憑證的雜湊唯一，且隨使用者刪除而連帶刪除', async () => {
    const user = await createUser(prisma);
    await prisma.refreshToken.create({
      data: { userId: user.id, tokenHash: 'hash-1', expiresAt: new Date(Date.now() + 86_400_000) },
    });
    await expect(
      prisma.refreshToken.create({
        data: { userId: user.id, tokenHash: 'hash-1', expiresAt: new Date() },
      }),
    ).rejects.toThrow();

    await prisma.user.delete({ where: { id: user.id } });
    expect(await prisma.refreshToken.count()).toBe(0);
  });

  it('一次性權杖以 purpose 區分用途，並隨使用者連帶刪除', async () => {
    const user = await createUser(prisma);
    await prisma.passwordToken.create({
      data: {
        userId: user.id,
        tokenHash: 'invite-hash',
        purpose: 'invitation',
        expiresAt: new Date(Date.now() + 3_600_000),
      },
    });
    await prisma.passwordToken.create({
      data: {
        userId: user.id,
        tokenHash: 'reset-hash',
        purpose: 'password_reset',
        expiresAt: new Date(Date.now() + 3_600_000),
      },
    });

    expect(await prisma.passwordToken.count({ where: { purpose: 'invitation' } })).toBe(1);
    await prisma.user.delete({ where: { id: user.id } });
    expect(await prisma.passwordToken.count()).toBe(0);
  });
});
