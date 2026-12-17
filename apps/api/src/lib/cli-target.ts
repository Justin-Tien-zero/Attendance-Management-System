import { createInterface } from 'node:readline/promises';

/**
 * 寫入資料庫的本機指令共用的防呆：顯示目標、要求確認。
 *
 * 這類指令在開發者的機器上執行、卻可能寫進正式資料庫；
 * 讓人在寫入前核對目標，是避免寫錯對象的唯一一道關卡。
 */

/**
 * 只顯示主機與資料庫名稱——連線字串含密碼，不該出現在終端機紀錄裡。
 *
 * 解析不出來時回傳 null 而非一句「無法解析」：確認畫面存在的意義就是讓人
 * 核對目標，目標不明時再問下去只是要人為一個未知的對象背書。
 */
export function describeTarget(databaseUrl: string): string | null {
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
export function diagnoseUrl(databaseUrl: string): string[] {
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

/** 互動式確認。只有明確輸入 yes 才算同意。 */
export async function confirm(question: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await rl.question(`${question}(yes/no) `);
    return answer.trim().toLowerCase() === 'yes';
  } finally {
    rl.close();
  }
}
