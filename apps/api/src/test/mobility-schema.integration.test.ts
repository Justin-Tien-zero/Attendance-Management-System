import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { closeTestPrisma, getTestPrisma, resetDatabase } from './db';
import { createUser } from './factories';

/**
 * 外派資料表的約束。
 *
 * 「每位外派者最多一件進行中案件」以手寫 migration 的 partial unique index 保證，
 * Prisma schema 看不到它；這裡直接寫入資料表，確認約束確實存在於資料庫。
 */

const prisma = getTestPrisma();

beforeEach(async () => {
  await resetDatabase(prisma);
});

afterAll(async () => {
  await closeTestPrisma();
});

describe('外派案件的資料庫約束', () => {
  it('同一位外派者不能有兩件進行中的案件', async () => {
    const user = await createUser(prisma);
    await prisma.mobilityCase.create({
      data: { assigneeId: user.id, originCountry: 'TW', hostCountry: 'JP' },
    });

    await expect(
      prisma.mobilityCase.create({
        data: { assigneeId: user.id, originCountry: 'TW', hostCountry: 'IN' },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('結案後可以再建立新的進行中案件', async () => {
    const user = await createUser(prisma);
    const first = await prisma.mobilityCase.create({
      data: { assigneeId: user.id, originCountry: 'TW', hostCountry: 'JP' },
    });
    await prisma.mobilityCase.update({ where: { id: first.id }, data: { status: 'closed' } });

    const second = await prisma.mobilityCase.create({
      data: { assigneeId: user.id, originCountry: 'TW', hostCountry: 'IN' },
    });
    expect(second.status).toBe('active');
  });

  it('不同外派者各自可以有進行中的案件', async () => {
    const [a, b] = [await createUser(prisma), await createUser(prisma)];
    for (const user of [a, b]) {
      await prisma.mobilityCase.create({
        data: { assigneeId: user.id, originCountry: 'TW', hostCountry: 'JP' },
      });
    }
    expect(await prisma.mobilityCase.count({ where: { status: 'active' } })).toBe(2);
  });
});
