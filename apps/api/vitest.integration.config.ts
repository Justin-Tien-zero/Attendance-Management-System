import { defineConfig } from 'vitest/config';

/**
 * 整合測試設定。
 *
 * 與單元測試分開執行：整合測試需要一個實際的 PostgreSQL 測試資料庫，
 * 且因共用同一份資料而必須序列執行，避免互相清空對方的資料。
 */
export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.integration.test.ts'],
    globalSetup: ['src/test/global-setup.ts'],
    // 所有整合測試共用同一個資料庫，必須逐檔依序執行
    fileParallelism: false,
    maxWorkers: 1,
    // 首次建立連線與套用 migration 需要較長時間
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
