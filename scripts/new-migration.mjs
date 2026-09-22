/**
 * 以非互動方式建立 migration。
 *
 * `prisma migrate dev` 在遇到「新增唯一約束」這類警告時會要求互動確認，
 * 不適合在自動化環境使用。此腳本改以 migrate diff 產生 SQL、寫入 migration
 * 目錄，再交由 migrate deploy 套用 —— 與正式環境完全相同的路徑。
 *
 * 用法：node scripts/new-migration.mjs <migration_name>
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const name = process.argv[2];
if (!name || !/^[a-z0-9_]+$/.test(name)) {
  console.error('用法：node scripts/new-migration.mjs <migration_name>（小寫英數與底線）');
  process.exit(1);
}

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('缺少 DATABASE_URL');
  process.exit(1);
}

const root = process.cwd();
const schema = resolve(root, 'apps/api/prisma/schema.prisma');
const migrationsDir = resolve(root, 'apps/api/prisma/migrations');
const prismaCli = resolve(root, 'node_modules/prisma/build/index.js');

const run = (args, opts = {}) =>
  execFileSync(process.execPath, [prismaCli, ...args], {
    encoding: 'utf8',
    env: { ...process.env, DATABASE_URL: url },
    ...opts,
  });

const sql = run([
  'migrate',
  'diff',
  '--from-url',
  url,
  '--to-schema-datamodel',
  schema,
  '--script',
]);

if (!sql.trim() || /^-- This is an empty migration/m.test(sql)) {
  console.log('資料庫結構已與 schema 一致，不需新增 migration。');
  process.exit(0);
}

const stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
const dir = resolve(migrationsDir, `${stamp}_${name}`);
mkdirSync(dir, { recursive: true });
writeFileSync(resolve(dir, 'migration.sql'), sql, 'utf8');
console.log(`已建立 migration：${stamp}_${name}`);

console.log(run(['migrate', 'deploy', '--schema', schema], { stdio: 'pipe' }));
