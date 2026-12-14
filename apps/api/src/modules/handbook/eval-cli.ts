import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { detectQuestionLanguage, type HandbookAnswer } from '@ams/shared';
import { PrismaClient } from '@prisma/client';
import { loadEnv } from '../../config/env';
import { createLogger } from '../../lib/logger';
import { createHandbookPorts } from './create-ports';
import {
  answerLanguageOk,
  buildCanonical,
  countFacts,
  formatRate,
  judge,
  normalizeExpected,
  normalizeSection,
  summarize,
  type EvalCategory,
  type EvalLang,
  type EvalQuestion,
} from './eval-score';
import { HandbookService } from './handbook.service';
import { corpusSidesFor, rankByBestCosine, toVector } from './retrieve';

/**
 * 評估集執行工具。
 *
 * 這個功能的品質沒辦法靠讀程式碼判斷——檢索有沒有撈到對的章節、手冊沒寫時
 * 會不會老實說不知道，都只能量。量出來的數字還有第二個用途：換模型、換嵌入
 * 供應商、改提示詞之後有基準可比，否則「好像變好了」永遠只是印象。
 *
 * 計分的判準在 eval-score.ts，有單元測試。這裡只負責取資料、呼叫、排版。
 *
 * 用法：
 *   npm run handbook:eval -- --check            # 預檢，不呼叫外部服務、不花錢
 *   npm run handbook:eval
 *   npm run handbook:eval -- --model claude-sonnet-5-5
 *   npm run handbook:eval -- --only zh-03,en-09
 *   npm run handbook:eval -- --yes
 */

const DEFAULT_SET = 'private/handbook/eval/questions.json';
const DEFAULT_OUT_DIR = 'private/handbook/eval/results';
const DEFAULT_CHUNKS = 'private/handbook/parsed/chunks.json';

interface QuestionResult {
  id: string;
  lang: EvalLang;
  category: EvalCategory;
  question: string;
  retrieved: boolean | null;
  cited: boolean | null;
  languageOk: boolean;
  grounded: boolean;
  factsFound: number;
  factsTotal: number;
  pass: boolean;
  reason: string;
  answer: string;
  citations: string[];
  retrievedSections: string[];
  ms: number;
}

interface RunMeta {
  model: string;
  embedding: string;
  topK: number;
  corpusId: string;
  chunkCount: number;
  setPath: string;
  ranAt: string;
}

async function confirm(prompt: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await rl.question(prompt)).trim().toLowerCase() === 'yes';
  } finally {
    rl.close();
  }
}

function arg(args: string[], name: string): string | undefined {
  const index = args.indexOf('--' + name);
  return index >= 0 ? args[index + 1] : undefined;
}

function print(r: QuestionResult): void {
  const mark = r.pass ? '[通過]' : '[未過]';
  const facts = r.factsTotal > 0 ? '  事實 ' + r.factsFound + '/' + r.factsTotal : '';
  console.log(
    '  ' + mark + ' ' + r.id.padEnd(6) + r.reason.padEnd(18) + facts + '  ' + r.ms + 'ms',
  );
  if (!r.pass) {
    console.log('         答案    ' + r.answer.slice(0, 110).replace(/\n/g, ' '));
    if (r.citations.length > 0) console.log('         引用    ' + r.citations.join('；'));
    if (r.retrievedSections.length > 0) {
      console.log('         檢索到  ' + r.retrievedSections.join('；'));
    }
  }
}

function report(results: QuestionResult[], meta: RunMeta): void {
  const summary = summarize(results);
  const answerable = results.filter((r) => r.category !== 'absent');
  const absent = results.filter((r) => r.category === 'absent');
  const zh = results.filter((r) => r.lang === 'zh');
  const en = results.filter((r) => r.lang === 'en');
  const ja = results.filter((r) => r.lang === 'ja');
  const times = results.map((r) => r.ms).sort((a, b) => a - b);
  const passed = (rows: QuestionResult[]) => rows.filter((r) => r.pass).length;

  console.log('\n=== 總結 ===');
  console.log('  作答模型      ' + meta.model);
  console.log('  嵌入模型      ' + meta.embedding + '（topK=' + meta.topK + '）');
  console.log('');
  console.log(
    '  檢索命中率    ' +
      formatRate(answerable.filter((r) => r.retrieved).length, answerable.length),
  );
  console.log(
    '  引用命中率    ' + formatRate(answerable.filter((r) => r.cited).length, answerable.length),
  );
  console.log('  拒答正確率    ' + formatRate(passed(absent), absent.length));
  console.log(
    '  誤拒答        ' +
      formatRate(answerable.filter((r) => !r.grounded).length, answerable.length),
  );
  console.log(
    '  作答語言正確  ' + formatRate(results.filter((r) => r.languageOk).length, results.length),
  );
  console.log('  整體通過      ' + formatRate(passed(results), results.length));
  console.log('');
  console.log('  中文題通過    ' + formatRate(passed(zh), zh.length));
  console.log('  英文題通過    ' + formatRate(passed(en), en.length));
  console.log('  日文題通過    ' + formatRate(passed(ja), ja.length));
  for (const category of ['table', 'narrative', 'absent'] as const) {
    const group = results.filter((r) => r.category === category);
    console.log('  ' + category.padEnd(12) + '  ' + formatRate(passed(group), group.length));
  }
  console.log('');
  console.log(
    '  回應時間      中位 ' +
      times[Math.floor(times.length / 2)] +
      'ms  最長 ' +
      times[times.length - 1] +
      'ms',
  );

  const failures = results.filter((r) => !r.pass);
  if (failures.length > 0) {
    console.log('\n=== 未通過 ===');
    for (const f of failures) {
      console.log('  ' + f.id.padEnd(6) + f.reason.padEnd(20) + f.question);
    }
  }

  /*
   * 寫成檔案才能跨輪比較：沒有基準線的話「換了模型好像變好了」永遠只是印象。
   * 檔名帶時間與模型，同一天比較兩個模型不會互相覆蓋。
   */
  const out = resolve(
    DEFAULT_OUT_DIR,
    meta.ranAt.replace(/[:.]/g, '-') + '_' + meta.model.replace(/[^\w.-]/g, '_') + '.json',
  );
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify({ meta, summary, results }, null, 2), 'utf8');
  console.log('\n  報告        ' + out);
}

/**
 * 預檢：評估集寫的章節是否真的存在於語料中。
 *
 * 對不上的題目會在正式執行時一律回報「檢索未命中」，而那是評估集的錯，
 * 不是系統的錯——分不清這兩者，量出來的命中率就沒有意義。讀切塊檔而非
 * 資料庫，所以金鑰還沒設、語料還沒匯入時就能先跑。
 */
function check(setPath: string, chunksPath: string): boolean {
  const chunks = JSON.parse(readFileSync(chunksPath, 'utf8')) as {
    chapter: string;
    section: { en: string; zh: string };
  }[];
  const canonical = buildCanonical(
    chunks.map((c) => ({ chapter: c.chapter, sectionEn: c.section.en, sectionZh: c.section.zh })),
  );
  const known = new Set(canonical.values());

  const raw = JSON.parse(readFileSync(setPath, 'utf8')) as { questions: EvalQuestion[] };
  const withSection = raw.questions.filter((q) => q.expectedSection);
  const missing = withSection.filter((q) => {
    const norm = normalizeExpected(canonical, q.expectedSection);
    return !norm || !known.has(norm);
  });

  console.log('  評估集      ' + setPath + '（' + raw.questions.length + ' 題）');
  console.log('  切塊產物    ' + chunksPath + '（' + chunks.length + ' 個區塊）');
  console.log('');

  // 拒答題沒有期望章節是正確的；有的話表示題目分類寫錯了
  const refuseWithSection = raw.questions.filter((q) => q.mustRefuse && q.expectedSection);
  for (const q of refuseWithSection) {
    console.log('  [可疑] ' + q.id + '  標為必須拒答卻指定了期望章節');
  }
  for (const q of missing) {
    console.log('  [查無] ' + q.id + '  ' + q.expectedSection);
  }

  const ok = missing.length === 0 && refuseWithSection.length === 0;
  console.log(
    ok
      ? '  全部 ' + withSection.length + ' 個期望章節都存在於語料中，評估集可以執行。'
      : '  有 ' + (missing.length + refuseWithSection.length) + ' 題需要修正後再執行。',
  );
  return ok;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const assumeYes = args.includes('--yes');

  if (args.includes('--check')) {
    const ok = check(
      resolve(arg(args, 'set') ?? DEFAULT_SET),
      resolve(arg(args, 'chunks') ?? DEFAULT_CHUNKS),
    );
    if (!ok) process.exitCode = 1;
    return;
  }

  const setPath = resolve(arg(args, 'set') ?? DEFAULT_SET);
  const only = arg(args, 'only')
    ?.split(',')
    .map((s) => s.trim());

  const raw = JSON.parse(readFileSync(setPath, 'utf8')) as { questions: EvalQuestion[] };
  const questions = only ? raw.questions.filter((q) => only.includes(q.id)) : raw.questions;
  if (questions.length === 0) {
    console.error('沒有要執行的題目。');
    process.exitCode = 1;
    return;
  }

  // 覆寫環境變數而非另外傳參：作答實作本來就從環境變數取模型，比較的才是同一條路徑
  const modelOverride = arg(args, 'model');
  if (modelOverride) process.env.HANDBOOK_ANSWER_MODEL = modelOverride;

  const env = loadEnv();
  const ports = createHandbookPorts(env);
  if (!ports) {
    console.error('HANDBOOK_PROVIDER 為 none。設定嵌入與作答的供應商後再執行。');
    process.exitCode = 1;
    return;
  }

  const prisma = new PrismaClient();
  const logger = createLogger(env);

  try {
    const corpus = await prisma.handbookCorpus.findFirst({
      where: { isActive: true },
      select: { id: true, chunkCount: true, embeddingModel: true },
    });
    if (!corpus) {
      console.error('資料庫中沒有啟用中的語料。先執行 npm run handbook:import。');
      process.exitCode = 1;
      return;
    }
    if (corpus.embeddingModel !== ports.embedding.model) {
      // 不同模型的向量不在同一個空間，量出來的數字沒有意義
      console.error(
        '語料以 ' +
          corpus.embeddingModel +
          ' 建立，但目前設定的嵌入模型是 ' +
          ports.embedding.model +
          '。重新匯入後再評估。',
      );
      process.exitCode = 1;
      return;
    }

    console.log('  評估集      ' + setPath + '（' + questions.length + ' 題）');
    console.log('  語料        ' + corpus.chunkCount + ' 個區塊，' + corpus.embeddingModel);
    console.log('  嵌入        ' + ports.embedding.model);
    console.log('  作答        ' + ports.answer.model);
    console.log('  取回區塊數  ' + env.HANDBOOK_TOP_K);

    /*
     * 每一題都是一次真實的外部呼叫，會產生費用。預設要人確認——
     * 這支腳本會被反覆執行來比較模型，忘記自己開了幾輪很容易。
     */
    if (!assumeYes) {
      if (!process.stdin.isTTY) {
        console.error('\n非互動環境需要 --yes 才會繼續。');
        process.exitCode = 1;
        return;
      }
      const proceed = await confirm(
        '\n要對 ' + ports.answer.model + ' 送出 ' + questions.length + ' 次提問嗎？(yes/no) ',
      );
      if (!proceed) {
        console.log('已取消。');
        return;
      }
    }

    const chunks = await prisma.handbookChunk.findMany({
      where: { corpusId: corpus.id },
      orderBy: { position: 'asc' },
    });
    const canonical = buildCanonical(chunks);

    const service = new HandbookService({ prisma, logger, ports, topK: env.HANDBOOK_TOP_K });
    const results: QuestionResult[] = [];
    console.log('');

    for (const q of questions) {
      const started = Date.now();
      const common = {
        id: q.id,
        lang: q.lang,
        category: q.category,
        question: q.question,
        factsTotal: q.expectedFacts?.length ?? 0,
      };

      let answer: HandbookAnswer;
      try {
        answer = await service.ask(q.question);
      } catch (error) {
        // 單題失敗不中斷整輪：一次逾時不該讓前面十幾題的結果付諸流水
        const failed: QuestionResult = {
          ...common,
          retrieved: null,
          cited: null,
          languageOk: false,
          grounded: false,
          factsFound: 0,
          pass: false,
          reason: '呼叫失敗：' + (error instanceof Error ? error.message : String(error)),
          answer: '',
          citations: [],
          retrievedSections: [],
          ms: Date.now() - started,
        };
        results.push(failed);
        print(failed);
        continue;
      }
      const ms = Date.now() - started;

      /*
       * 檢索診斷：用與服務相同的純函式重算一次排名。
       *
       * 目的是把「檢索沒撈到」與「撈到了但作答沒用」分開——兩者的修法完全不同，
       * 前者要改切塊或嵌入，後者要改提示詞。額外的問句向量化在免費額度下沒有成本。
       */
      const lang = detectQuestionLanguage(q.question);
      const [queryVector] = await ports.embedding.embed([q.question], 'query');
      const sides = corpusSidesFor(lang);
      const ranked = rankByBestCosine(
        queryVector,
        chunks.map((c) => ({
          vectors: sides.map((side) => toVector(side === 'zh' ? c.embeddingZh : c.embeddingEn)),
          value: c,
        })),
        env.HANDBOOK_TOP_K,
      );

      const retrievedSections = [
        ...new Set(
          ranked.map((r) => normalizeSection(canonical, r.value.chapter, r.value.sectionZh)),
        ),
      ];
      const citations = answer.citations.map((c) =>
        normalizeSection(canonical, c.chapter, c.section),
      );
      const expected = normalizeExpected(canonical, q.expectedSection);

      const retrieved = expected ? retrievedSections.includes(expected) : null;
      const cited = expected ? citations.includes(expected) : null;
      const languageOk = answerLanguageOk(answer.answer, q.lang);
      const factsFound = countFacts(answer.answer, q.expectedFacts);

      const { pass, reason } = judge({
        question: q,
        grounded: answer.grounded,
        citationCount: answer.citations.length,
        cited,
        retrieved,
        languageOk,
        factsFound,
      });

      const result: QuestionResult = {
        ...common,
        retrieved,
        cited,
        languageOk,
        grounded: answer.grounded,
        factsFound,
        pass,
        reason,
        answer: answer.answer,
        citations,
        retrievedSections,
        ms,
      };
      results.push(result);
      print(result);
    }

    report(results, {
      model: ports.answer.model,
      embedding: ports.embedding.model,
      topK: env.HANDBOOK_TOP_K,
      corpusId: corpus.id,
      chunkCount: corpus.chunkCount,
      setPath,
      ranAt: new Date().toISOString(),
    });
  } finally {
    await prisma.$disconnect();
  }
}

void main();
