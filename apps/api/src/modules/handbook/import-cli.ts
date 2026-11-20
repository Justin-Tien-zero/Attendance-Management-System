import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { PrismaClient } from '@prisma/client';
import { loadEnv } from '../../config/env';
import { createHandbookPorts } from './create-ports';
import { BATCH_RETRY } from './voyage-embedding';
import { importCorpus, type ImportChunk } from './import-corpus';

/**
 * 語料匯入指令。
 *
 * 在本機執行、寫進正式資料庫：手冊與切塊產物都不進版控，也不在容器的建置脈絡內，
 * 讓部署流程去讀一份它看不到的檔案只會讓部署變脆。
 *
 * 用法：
 *   npm run handbook:import -- private/handbook/parsed/chunks.json
 *   npm run handbook:import -- <檔案> --yes     # 非互動（CI／腳本）
 */

/**
 * 只顯示主機與資料庫名稱——連線字串含密碼，不該出現在終端機紀錄裡。
 *
 * 解析不出來時回傳 null 而非一句「無法解析」：確認畫面存在的意義就是讓人
 * 核對目標，目標不明時再問下去只是要人為一個未知的對象背書。
 */
function describeTarget(databaseUrl: string): string | null {
  try {
    const url = new URL(databaseUrl);
    return `${url.hostname}:${url.port || '5432'}${url.pathname}`;
  } catch {
    return null;
  }
}

/**
 * 解析失敗時的可能原因。
 *
 * 一律不印出字串本身——它含密碼。只回報「哪一類字元出現在憑證段」這種
 * 足以讓人自己找出問題、又不洩漏內容的線索。
 */
function diagnoseUrl(databaseUrl: string): string[] {
  const hints: string[] = [];
  if (/^["']|["']$/.test(databaseUrl)) {
    hints.push('字串本身的前後帶有引號——PowerShell 的引號不該包含在值裡面');
  }

  const schemeEnd = databaseUrl.indexOf('://');
  const at = databaseUrl.lastIndexOf('@');
  if (schemeEnd < 0 || at < schemeEnd) {
    hints.push('找不到 scheme://使用者:密碼@主機 的結構');
    return hints;
  }

  const credentials = databaseUrl.slice(schemeEnd + 3, at);
  for (const [char, name] of [
    ['#', '井字號'],
    ['/', '斜線'],
  ] as const) {
    if (credentials.includes(char)) {
      hints.push(
        `使用者名稱或密碼含有${name} ${char}，需改寫為百分號編碼（${char === '#' ? '%23' : '%2F'}）`,
      );
    }
  }

  const authority = databaseUrl.slice(at + 1);
  const port = authority.split('/')[0]?.split(':')[1];
  if (port && !/^\d+$/.test(port)) {
    hints.push('連接埠不是數字——是否複製到含有 ${{...}} 的樣板而非實際的值');
  }

  if (hints.length === 0)
    hints.push('原因不明，請確認是從 Postgres 服務的 DATABASE_PUBLIC_URL 複製的完整值');
  return hints;
}

async function confirm(target: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await rl.question(`確定要匯入語料到 ${target} 嗎？(yes/no) `);
    return answer.trim().toLowerCase() === 'yes';
  } finally {
    rl.close();
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const assumeYes = args.includes('--yes');
  const file = args.find((arg) => !arg.startsWith('--'));
  if (!file) {
    console.error('用法：npm run handbook:import -- <chunks.json> [--yes]');
    process.exitCode = 1;
    return;
  }

  const chunks: ImportChunk[] = JSON.parse(readFileSync(file, 'utf8'));
  const env = loadEnv();
  // 匯入是一次性作業：遇到限流就等，等幾分鐘換得完整的語料比失敗重來划算
  const ports = createHandbookPorts(env, { embeddingRetry: BATCH_RETRY });
  if (!ports) {
    console.error('HANDBOOK_PROVIDER 為 none，沒有可用的嵌入服務。設定後再執行匯入。');
    process.exitCode = 1;
    return;
  }

  const target = describeTarget(env.DATABASE_URL);
  if (!target) {
    // 核對不了目標就不該往下走——那道確認的意義全在這裡
    console.error('無法從 DATABASE_URL 判斷目標資料庫，為避免寫錯對象，匯入中止。');
    for (const hint of diagnoseUrl(env.DATABASE_URL)) console.error(`  - ${hint}`);
    process.exitCode = 1;
    return;
  }

  console.log(`  來源檔案    ${file}`);
  console.log(`  區塊數      ${chunks.length}`);
  console.log(`  嵌入模型    ${ports.embedding.model}（${ports.embedding.dimensions} 維）`);
  console.log(`  目標資料庫  ${target}`);

  /*
   * 非互動執行必須帶明確旗標。預設繼續的話，一個排程或 CI 任務就能
   * 把測試語料寫進正式資料庫，而那在事後很難看得出來。
   */
  if (!assumeYes) {
    if (!process.stdin.isTTY) {
      console.error('\n非互動環境需要 --yes 才會繼續。');
      process.exitCode = 1;
      return;
    }
    if (!(await confirm(target))) {
      console.log('已取消。');
      return;
    }
  }

  const prisma = new PrismaClient();
  try {
    const result = await importCorpus({
      prisma,
      embedding: ports.embedding,
      chunks,
      onProgress: (done, total) => {
        process.stdout.write(`\r  向量化      ${done}/${total}`);
      },
    });
    console.log(`\n  完成        版本 ${result.corpusId}，${result.chunkCount} 個區塊已啟用`);
  } catch (error) {
    // 既有語料不受影響：新版本從未啟用，失敗時連同其區塊一併刪除
    console.error('\n匯入失敗，既有語料維持可用。');
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

void main();
