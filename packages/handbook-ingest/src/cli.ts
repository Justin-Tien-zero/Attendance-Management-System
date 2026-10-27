import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractBlocks } from './blocks';
import { readDocumentXml } from './docx';
import {
  applyRedactions,
  findResidual,
  redactAll,
  scanIdentifiers,
  type RedactionConfig,
} from './redact';
import { buildUnits, findToc } from './units';

/**
 * 解析員工手冊，產出結構化單元供後續切塊與向量化。
 *
 * 用法：npm run parse --workspace @ams/handbook-ingest
 *
 * 輸入與輸出都在 private/ 底下。該目錄整個不進版控——手冊是公司營業資訊，
 * 而解析後的 JSON 含有完全相同的內容，受保護的程度必須一致。
 */

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../../..');
const inputDir = join(repoRoot, 'private', 'handbook');
const outputDir = join(inputDir, 'parsed');

function findDocx(): string {
  const files = readdirSync(inputDir).filter((f) => f.endsWith('.docx') && !f.startsWith('~$'));
  if (files.length === 0) throw new Error(`${inputDir} 底下找不到 .docx`);
  if (files.length > 1) {
    throw new Error(`${inputDir} 底下有多個 .docx，請指明要解析哪一份：\n  ${files.join('\n  ')}`);
  }
  return join(inputDir, files[0]);
}

/**
 * 載入去識別化規則。
 *
 * 規則檔不存在時**不靜默略過**：產物會帶著真實公司與人名，而這份產物的用途
 * 之一是對外展示。寧可大聲警告，也不要讓人以為已經處理過。
 */
function loadConfig(): RedactionConfig & { excludeChapters?: string[] } {
  const path = join(inputDir, 'redaction.json');
  if (!existsSync(path)) {
    console.warn('⚠ 找不到 redaction.json，本次輸出未做去識別化，請勿對外展示');
    return { rules: [] };
  }
  return JSON.parse(readFileSync(path, 'utf8')) as RedactionConfig & {
    excludeChapters?: string[];
  };
}

function main(): void {
  const source = findDocx();
  console.log('來源：', source.replace(repoRoot, '.'));

  const blocks = extractBlocks(readDocumentXml(source));
  const toc = findToc(blocks);
  const config = loadConfig();
  const parsed = buildUnits(blocks, toc, { excludeChapters: config.excludeChapters });
  const { units, report: redaction } = redactAll(parsed.units, config);
  const report = parsed.report;

  mkdirSync(outputDir, { recursive: true });
  writeFileSync(join(outputDir, 'units.json'), JSON.stringify(units, null, 2), 'utf8');
  writeFileSync(join(outputDir, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
  // 目錄同樣含公司名（例如「六大核心價值」那一條），輸出前一併處理
  const safeToc = toc.entries.map((e) => ({
    ...e,
    en: applyRedactions(e.en, config.rules),
    zh: applyRedactions(e.zh, config.rules),
    ...(e.chapter ? { chapter: applyRedactions(e.chapter, config.rules) } : {}),
  }));
  writeFileSync(join(outputDir, 'toc.json'), JSON.stringify(safeToc, null, 2), 'utf8');
  writeFileSync(
    join(outputDir, 'redaction-report.json'),
    JSON.stringify(redaction, null, 2),
    'utf8',
  );

  console.log('\n=== 解析結果 ===');
  console.log(
    `  區塊          ${report.blocks}（段落 ${report.paragraphs}、表格 ${report.tables}）`,
  );
  console.log(`  目錄條目      ${report.tocEntries}（位於第 ${toc.index} 個區塊）`);
  console.log(`  對應到章節    ${report.chapterHits} 個標題`);
  console.log(`  雙語單元      ${report.units}`);
  console.log(`    ├─ 標題     ${report.headings}`);
  console.log(`    └─ 表格列   ${report.tableRows}`);
  console.log(`  僅英文        ${report.enOnly}`);
  console.log(`  僅中文        ${report.zhOnly}`);
  console.log(`  拆分可疑      ${report.suspectSplits}  ← 需人工檢視`);
  console.log(`  已排除        ${report.excluded}（文件管理資訊與整章排除）`);

  console.log('\n=== 去識別化 ===');
  console.log(`  替換          ${redaction.total} 處，涵蓋 ${redaction.hits.length} 條規則`);
  if (redaction.residual.length > 0) {
    console.log('  ✖ 仍有殘留，請勿對外展示：');
    for (const r of redaction.residual) console.log(`      ${r.term}  ${r.count} 次`);
  } else {
    console.log('  ✅ 規則殘留：無');
  }
  if (redaction.identifiers.length > 0) {
    console.log('  ⚠ 另有通用掃描發現的識別資訊，請人工確認：');
    for (const f of redaction.identifiers) {
      console.log(`      ${f.kind}：${f.samples.join('、').slice(0, 110)}`);
    }
  } else {
    console.log('  ✅ 通用掃描：無網址、郵件或網域');
  }
  /*
   * 對**所有輸出檔**做最後一次掃描，而不只是單元。
   *
   * 去識別化原本只跑過 units，目錄檔就這樣帶著公司名寫了出去。
   * 逐檔處理必然會漏掉下一個新增的輸出——守住出口比守住每一條支流可靠。
   */
  const everything = [JSON.stringify(units), JSON.stringify(safeToc)].join('\n');
  const leaks = [
    ...findResidual(everything, config.rules).map((r) => `${r.term}（${r.count} 次）`),
    ...scanIdentifiers(everything).map((f) => `${f.kind}：${f.samples.join('、')}`),
  ];
  if (leaks.length > 0) {
    console.log('\n✖ 輸出檔仍含識別資訊，請勿對外展示：');
    for (const leak of leaks) console.log(`    ${leak}`);
  } else {
    console.log('\n✅ 全部輸出檔皆無識別資訊');
  }

  console.log('\n輸出：', outputDir.replace(repoRoot, '.'));
}

main();
