import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Unit } from './units';

/**
 * 列出需要人工判斷的解析結果。
 *
 * 用法：npm run review --workspace @ams/handbook-ingest
 *
 * 解析器不會自作主張修補不確定的地方——它把不確定之處標記出來交給人看。
 * 靜默猜測會讓錯誤混進向量庫，而向量庫裡的錯誤在問答階段才會浮現，屆時極難追查。
 */

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const units: Unit[] = JSON.parse(
  readFileSync(join(root, 'private', 'handbook', 'parsed', 'units.json'), 'utf8'),
);

const clip = (text: string, n: number): string =>
  text.replace(/\n/g, ' ⏎ ').slice(0, n) + (text.length > n ? '…' : '');

const suspects = units.filter((u) => u.suspect);
console.log(`\n════════ 一、拆分可疑（${suspects.length} 筆）════════`);
console.log('中英交替出現多次，「英文在前、中文在後」的一刀兩段不成立。\n');
for (const u of suspects) {
  console.log(`[#${u.index}] ${u.kind}  章節: ${u.sectionPath.join(' › ') || '(無)'}`);
  console.log(`  EN → ${clip(u.en, 150)}`);
  console.log(`  ZH → ${clip(u.zh, 150)}\n`);
}

const enOnly = units.filter((u) => u.en && !u.zh);
console.log(`\n════════ 二、僅英文、無中譯（${enOnly.length} 筆）════════`);
console.log('可能本來就沒中譯，也可能是配對規則漏接。附上前後文供判斷。\n');
for (const u of enOnly) {
  const prev = units[u.index - 1];
  const next = units[u.index + 1];
  console.log(`[#${u.index}] ${u.kind}  章節: ${u.sectionPath.join(' › ') || '(無)'}`);
  console.log(`  本筆 EN → ${clip(u.en, 130)}`);
  if (prev) console.log(`  上一筆  → [${prev.kind}] ${clip(prev.zh || prev.en, 70)}`);
  if (next) console.log(`  下一筆  → [${next.kind}] ${clip(next.zh || next.en, 70)}`);
  console.log('');
}
