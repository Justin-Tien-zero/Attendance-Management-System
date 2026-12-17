import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';
import globals from 'globals';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/build/**',
      '**/coverage/**',
      '**/node_modules/**',
      'apps/api/src/generated/**',
      // 不進版控的私有素材（手冊原文、示範影片腳本），不屬於專案程式碼
      'private/**',
    ],
  },
  js.configs.recommended,
  {
    // 後端與工具腳本執行於 Node，前端另於下方覆寫為瀏覽器環境
    languageOptions: {
      globals: { ...globals.node },
    },
  },
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { prefer: 'type-imports', fixStyle: 'inline-type-imports' },
      ],
      'no-console': ['warn', { allow: ['warn', 'error'] }],
      eqeqeq: ['error', 'always', { null: 'ignore' }],
    },
  },
  {
    files: [
      '**/*.test.ts',
      '**/*.test.tsx',
      '**/seed.ts',
      '**/seed-demo.ts',
      '**/scripts/**',
      '**/test/**',
      // 命令列工具：解析報告就是它的輸出，console 是正當用途
      'packages/handbook-ingest/src/cli.ts',
      'packages/handbook-ingest/src/review.ts',
      'packages/handbook-ingest/src/chunk-cli.ts',
      'apps/api/src/modules/handbook/import-cli.ts',
      'apps/api/src/modules/handbook/eval-cli.ts',
      'apps/api/src/modules/mobility/import-cli.ts',
    ],
    rules: {
      'no-console': 'off',
      '@typescript-eslint/no-explicit-any': 'off',
    },
  },
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    languageOptions: {
      globals: { ...globals.browser },
    },
  },
  {
    // 瀏覽器自動化腳本在 Node 下執行，但傳給 page.evaluate 的函式是在
    // 瀏覽器裡跑的，因此同一個檔案同時需要兩邊的全域
    files: ['apps/web/scripts/**/*.mjs'],
    languageOptions: {
      globals: { ...globals.node, ...globals.browser },
    },
  },
  prettier,
);
