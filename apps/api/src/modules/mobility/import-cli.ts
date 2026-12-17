import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { PrismaClient } from '@prisma/client';
import { loadEnv } from '../../config/env';
import { confirm, describeTarget, diagnoseUrl } from '../../lib/cli-target';
import { parsePlaybookFile, type PlaybookFile } from './playbook-file';
import { importPlaybook } from './playbook-import';
import { describePlaybookIssue, validatePlaybookFile } from './playbook-validate';

/**
 * 外派手冊匯入指令。
 *
 * 用法：
 *   npm run mobility:import -- apps/api/mobility-playbooks/tw-jp/2027-01-01.yaml
 *   npm run mobility:import -- apps/api/mobility-playbooks            # 整個目錄
 *   npm run mobility:import -- <檔案或目錄…> --yes                    # 非互動
 *
 * 先解析並檢核**所有**檔案，任一份有問題就列出全部問題、一份都不寫入；
 * 全部通過後才確認目標並逐份匯入，每份各自在一個交易內完成。
 */

function collectFiles(paths: string[]): string[] {
  const files: string[] = [];
  for (const path of paths) {
    if (statSync(path).isDirectory()) {
      const children = readdirSync(path).map((name) => join(path, name));
      files.push(
        ...collectFiles(children.filter((c) => statSync(c).isDirectory() || /\.ya?ml$/.test(c))),
      );
    } else {
      files.push(path);
    }
  }
  return files.sort();
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const assumeYes = args.includes('--yes');
  const paths = args.filter((arg) => !arg.startsWith('--'));
  if (paths.length === 0) {
    console.error('用法：npm run mobility:import -- <檔案或目錄…> [--yes]');
    process.exitCode = 1;
    return;
  }

  const files = collectFiles(paths);
  const parsed: { path: string; file: PlaybookFile }[] = [];
  let failed = false;
  for (const path of files) {
    const result = parsePlaybookFile(readFileSync(path, 'utf8'));
    if (!result.ok) {
      failed = true;
      console.error(`\n✗ ${path}`);
      for (const e of result.errors)
        console.error(`  - ${e.path ? `${e.path}：` : ''}${e.message}`);
      continue;
    }
    const issues = validatePlaybookFile(result.file);
    if (issues.length > 0) {
      failed = true;
      console.error(`\n✗ ${path}`);
      for (const issue of issues) console.error(`  - ${describePlaybookIssue(issue)}`);
      continue;
    }
    parsed.push({ path, file: result.file });
  }
  if (failed) {
    console.error('\n檢核未通過，沒有寫入任何資料。');
    process.exitCode = 1;
    return;
  }

  const env = loadEnv();
  const target = describeTarget(env.DATABASE_URL);
  if (!target) {
    console.error('無法從 DATABASE_URL 判斷目標資料庫，為避免寫錯對象，匯入中止。');
    for (const hint of diagnoseUrl(env.DATABASE_URL)) console.error(`  - ${hint}`);
    process.exitCode = 1;
    return;
  }

  for (const { path, file } of parsed) {
    console.log(
      `  ${file.origin} → ${file.host}  ${file.effectiveFrom}  ${file.steps.length} 個步驟  ${path}`,
    );
  }
  console.log(`  目標資料庫  ${target}`);

  if (!assumeYes) {
    if (!process.stdin.isTTY) {
      console.error('\n非互動環境需要 --yes 才會繼續。');
      process.exitCode = 1;
      return;
    }
    if (!(await confirm(`確定要匯入 ${parsed.length} 份手冊到 ${target} 嗎？`))) {
      console.log('已取消。');
      return;
    }
  }

  const prisma = new PrismaClient();
  try {
    for (const { path, file } of parsed) {
      const result = await importPlaybook(prisma, file, {
        sourceFile: relative(process.cwd(), path).replaceAll('\\', '/'),
      });
      if (result.ok) {
        console.log(`✓ ${path}  ${result.replaced ? '已取代同生效日的版本' : '已新增版本'}`);
      } else if (result.reason === 'version_in_use') {
        process.exitCode = 1;
        console.error(
          `✗ ${path}  生效日 ${result.effectiveFrom} 的版本已被案件採用，不可修改；請以新的生效日另立版本`,
        );
      } else {
        process.exitCode = 1;
        for (const issue of result.issues)
          console.error(`✗ ${path}  ${describePlaybookIssue(issue)}`);
      }
    }
  } finally {
    await prisma.$disconnect();
  }
}

void main();
