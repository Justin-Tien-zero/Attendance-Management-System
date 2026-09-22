import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // 環境變數與後端共用同一組 .env / .env.local（放在 monorepo 根目錄）
  envDir: fileURLToPath(new URL('../..', import.meta.url)),
  server: {
    port: 3000,
    // 容器內以輪詢偵測檔案變更，確保掛載目錄的修改能觸發熱重載
    watch: { usePolling: true },
    // 未設定 VITE_API_BASE_URL 時，/api 由 dev server 轉發到本機 API
    proxy: { '/api': { target: 'http://localhost:4000', changeOrigin: false } },
  },
  preview: { port: 3000 },
});
