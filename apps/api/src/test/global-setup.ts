import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { assertNotDevelopmentDatabase } from './db';
import { loadTestEnv } from './load-env';

/**
 * 整合測試的全域前置作業：在測試資料庫上套用最新的資料庫結構。
 *
 * 使用 migrate deploy 而非 db push，確保測試跑的是與正式環境相同的 migration，
 * 遺漏或錯誤的 migration 會在此被抓到。
 *
 * 直接以 node 執行 Prisma CLI 的進入點，不經 npx 與 shell：跨平台一致，
 * 也避免將參數交給 shell 拼接。
 */
export default function setup(): void {
  loadTestEnv();

  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    throw new Error('整合測試需要 TEST_DATABASE_URL，請於 .env 設定後再執行 test:integration');
  }
  assertNotDevelopmentDatabase(url);

  // 由專案根目錄解析 Prisma CLI 的進入點（工具鏈位於根層 workspace）
  const prismaCli = resolve(process.cwd(), '../../node_modules/prisma/build/index.js');
  const schemaPath = resolve(process.cwd(), 'prisma/schema.prisma');

  console.log('[integration] 於測試資料庫套用 migration...');
  execFileSync(process.execPath, [prismaCli, 'migrate', 'deploy', '--schema', schemaPath], {
    stdio: 'inherit',
    env: { ...process.env, DATABASE_URL: url },
  });
}
