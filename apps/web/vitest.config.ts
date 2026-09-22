import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'jsdom',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    // 前端測試於後續任務加入，此時不應因無測試檔而失敗
    passWithNoTests: true,
  },
});
