import { PrismaClient } from '@prisma/client';
import { loadTestEnv } from './load-env';

/**
 * 整合測試的資料庫生命週期工具。
 *
 * 整合測試一律連到 TEST_DATABASE_URL 指向的獨立資料庫，絕不碰開發資料庫：
 * resetDatabase() 會清空所有資料表，誤指向開發資料庫將造成資料遺失。
 */

let client: PrismaClient | null = null;

/** 取得測試資料庫連線。同一個行程內共用單一連線。 */
export function getTestPrisma(): PrismaClient {
  if (client) return client;

  loadTestEnv();

  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    throw new Error('整合測試需要 TEST_DATABASE_URL，請於 .env 設定後再執行 test:integration');
  }
  assertNotDevelopmentDatabase(url);

  client = new PrismaClient({ datasources: { db: { url } } });
  return client;
}

/**
 * 防呆：測試資料庫名稱必須含有 test，避免誤將開發或正式資料庫清空。
 */
export function assertNotDevelopmentDatabase(url: string): void {
  const database = new URL(url).pathname.replace(/^\//, '');
  if (!/test/i.test(database)) {
    throw new Error(
      `拒絕在資料庫「${database}」上執行整合測試：名稱必須包含 test，以免清空非測試資料`,
    );
  }
}

/**
 * 清空所有資料表。
 *
 * 以 information_schema 動態取得資料表清單，因此不需隨 schema 變更而維護。
 * TRUNCATE ... CASCADE 一次處理外鍵關聯，RESTART IDENTITY 重設序列。
 */
export async function resetDatabase(prisma: PrismaClient = getTestPrisma()): Promise<void> {
  const rows: { tablename: string }[] = await prisma.$queryRaw`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
  `;

  if (rows.length === 0) return;

  const tables = rows.map((r) => `"public"."${r.tablename}"`).join(', ');
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${tables} RESTART IDENTITY CASCADE`);
}

/** 關閉連線。於測試檔的 afterAll 呼叫。 */
export async function closeTestPrisma(): Promise<void> {
  if (client) {
    await client.$disconnect();
    client = null;
  }
}
