import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildChunks, estimateTokens } from './chunk';
import type { Unit } from './units';

/** 用法：npm run chunk --workspace @ams/handbook-ingest */
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const dir = join(root, 'private', 'handbook', 'parsed');
const units: Unit[] = JSON.parse(readFileSync(join(dir, 'units.json'), 'utf8'));

const chunks = buildChunks(units);
writeFileSync(join(dir, 'chunks.json'), JSON.stringify(chunks, null, 2), 'utf8');

const sizes = chunks.map((c) => c.tokens.en + c.tokens.zh).sort((a, b) => a - b);
const at = (q: number): number => sizes[Math.min(Math.floor(sizes.length * q), sizes.length - 1)];

console.log('=== 切塊結果 ===');
console.log(`  輸入單元      ${units.length}`);
console.log(`  產出區塊      ${chunks.length}`);
console.log(
  `  大小(tokens)  最小 ${sizes[0]}  中位 ${at(0.5)}  p90 ${at(0.9)}  最大 ${sizes[sizes.length - 1]}`,
);
console.log(`  中文單薄的區塊  ${chunks.filter((c) => c.zhThin).length}`);
console.log(`  涵蓋章節      ${new Set(chunks.map((c) => c.chapter)).size}`);

const totalEmbed = chunks.reduce(
  (n, c) => n + estimateTokens(c.embed.en) + estimateTokens(c.embed.zh),
  0,
);
console.log(`  向量化總量    ${totalEmbed.toLocaleString()} tokens（兩語各一份）`);

console.log('\n=== 每章的區塊數 ===');
const byChapter = new Map<string, number>();
for (const c of chunks) byChapter.set(c.chapter, (byChapter.get(c.chapter) ?? 0) + 1);
for (const [k, v] of byChapter) console.log(`  ${String(v).padStart(3)}  ${k}`);
