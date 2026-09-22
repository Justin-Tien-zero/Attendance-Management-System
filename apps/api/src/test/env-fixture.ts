import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadEnv, type Env } from '../config/env';

/** 每個測試行程使用獨立的暫存上傳目錄。 */
const uploadDir = mkdtempSync(join(tmpdir(), 'ams-test-uploads-'));

/** 測試用的最小可用環境設定。個別測試可覆寫需要的欄位。 */
export function testEnv(overrides: Partial<Record<string, string>> = {}): Env {
  return loadEnv({
    NODE_ENV: 'test',
    DATABASE_URL: 'postgresql://ams:pw@localhost:5432/ams_test?schema=public',
    APP_BASE_URL: 'http://localhost:3000',
    JWT_ACCESS_SECRET: 'test_access_secret_used_only_in_tests_0001',
    JWT_REFRESH_SECRET: 'test_refresh_secret_used_only_in_tests_002',
    DEFAULT_ADMIN_EMAIL: 'admin@example.com',
    DEFAULT_ADMIN_PASSWORD: 'Admin1234',
    SMTP_HOST: 'localhost',
    MAIL_FROM_ADDRESS: 'no-reply@example.com',
    SCHEDULER_ENABLED: 'false',
    UPLOAD_DIR: uploadDir,
    UPLOAD_MAX_BYTES: '4096',
    ...overrides,
  } as NodeJS.ProcessEnv);
}
