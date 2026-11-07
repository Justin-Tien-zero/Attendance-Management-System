import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * 載入倉庫根目錄的 .env 與 .env.local。
 *
 * 這個專案不使用 dotenv 套件，環境變數一律由 Node 的 `--env-file-if-exists`
 * 載入，並寫在各個 npm script 裡。但 `test:integration` 執行的是 vitest，
 * 而 `--env-file` 不能經由 NODE_OPTIONS 傳遞，因此那條路走不通。
 *
 * 改為在測試自己的進入點載入：行為與其他指令一致（.env 先、.env.local 覆寫），
 * 且不管 vitest 怎麼被呼叫、從哪個目錄執行都成立——先前依賴 vitest 的隱式
 * env 解析，換個執行方式就會得到「找不到 TEST_DATABASE_URL」。
 *
 * 已存在於環境中的變數不會被覆寫，CI 以真實環境變數注入時仍然優先。
 */

let loaded = false;

export function loadTestEnv(): void {
  if (loaded) return;
  loaded = true;

  // 由 apps/api/src/test 回推四層到倉庫根目錄。
  // 這個 workspace 編譯為 CommonJS，不能用 import.meta
  const root = resolve(__dirname, '../../../..');
  for (const name of ['.env', '.env.local']) {
    const path = resolve(root, name);
    if (existsSync(path)) process.loadEnvFile(path);
  }
}
