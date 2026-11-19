import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { HANDBOOK_QUESTION_MAX_LENGTH } from '@ams/shared';
import { hashPassword } from '../lib/password';
import type { HandbookPorts } from '../modules/handbook/create-ports';
import type { AnswerRequest, AnswerResult } from '../modules/handbook/ports';
import { toBuffer } from '../modules/handbook/retrieve';
import { cookieHeader, createTestApp } from './app-fixture';
import { closeTestPrisma, getTestPrisma, resetDatabase } from './db';
import { createUser, createWorkSchedule } from './factories';

/**
 * 問答端點。外部服務以假的實作注入，測試的是端點與語料的接合，
 * 不是嵌入模型的品質——後者由評估集另行量測。
 */

const PASSWORD = 'Passw0rd';
const v = (...values: number[]) => Float32Array.from(values);

/** 下一次作答要回傳的結果，由各測試在呼叫前設定。 */
let nextAnswer: AnswerResult = { grounded: true, answer: '', usedContextIndices: [] };
let answerCalls: AnswerRequest[] = [];
let embedFails = false;

const ports: HandbookPorts = {
  embedding: {
    model: 'test-embedding',
    dimensions: 3,
    embed: async () => {
      if (embedFails) throw new Error('嵌入服務不可達');
      return [v(0, 1, 0)];
    },
  },
  answer: {
    model: 'test-answer',
    answer: async (req) => {
      answerCalls.push(req);
      return nextAnswer;
    },
  },
};

const { app } = createTestApp({}, ports);
// 語料未就緒的情境需要一個沒有注入外部服務的實例
const disabled = createTestApp({}, null);
const prisma = getTestPrisma();

async function loginAs(role: 'admin' | 'employee' = 'employee') {
  const schedule = await createWorkSchedule(prisma);
  const u = await createUser(prisma, { role, workScheduleId: schedule.id });
  await prisma.user.update({
    where: { id: u.id },
    data: { passwordHash: await hashPassword(PASSWORD) },
  });
  const res = await request(app)
    .post('/api/auth/login')
    .send({ email: u.email, password: PASSWORD });
  return cookieHeader(res.headers);
}

/** 兩個區塊：休假政策（中文向量接近問句）與所得稅（中文側單薄）。 */
async function seedCorpus() {
  const corpus = await prisma.handbookCorpus.create({
    data: { chunkCount: 2, embeddingModel: 'test-embedding', dimensions: 3, isActive: true },
  });
  await prisma.handbookChunk.createMany({
    data: [
      {
        corpusId: corpus.id,
        position: 0,
        chapter: '人力資源政策篇',
        sectionEn: 'Leave Policy',
        sectionZh: '休假政策',
        contentEn: 'Sick leave beyond three days requires a medical certificate.',
        contentZh: '病假連續三天以上須檢附醫師證明。',
        embeddingEn: toBuffer(v(1, 0, 0)),
        embeddingZh: toBuffer(v(0, 1, 0)),
      },
      {
        corpusId: corpus.id,
        position: 1,
        chapter: '薪酬與福利篇',
        sectionEn: 'Income Tax',
        sectionZh: '所得稅',
        contentEn: 'Up to 250000：Nil；250001 to 500000：5%.',
        contentZh: '所得稅扣繳',
        embeddingEn: toBuffer(v(0, 0, 1)),
        embeddingZh: toBuffer(v(0, 0, 1)),
        zhThin: true,
      },
    ],
  });
  return corpus;
}

beforeEach(async () => {
  await resetDatabase(prisma);
  answerCalls = [];
  embedFails = false;
  nextAnswer = { grounded: true, answer: '', usedContextIndices: [] };
});

afterAll(async () => {
  await closeTestPrisma();
});

describe('手冊問答端點', () => {
  it('未登入者取不到任何內容', async () => {
    await seedCorpus();
    const ask = await request(app).post('/api/handbook/ask').send({ question: '病假規定？' });
    expect(ask.status).toBe(401);
    expect(ask.body.error.code).toBe('unauthenticated');

    // 語料版本資訊同樣不對外公開
    expect((await request(app).get('/api/handbook/status')).status).toBe(401);
  });

  it('依據手冊作答並附上實際使用的章節', async () => {
    await seedCorpus();
    const cookies = await loginAs();
    nextAnswer = {
      grounded: true,
      answer: '病假連續三天以上須檢附醫師證明。',
      usedContextIndices: [0],
    };

    const res = await request(app)
      .post('/api/handbook/ask')
      .set('Cookie', cookies)
      .send({ question: '病假要什麼證明？' });

    expect(res.status).toBe(200);
    expect(res.body.locale).toBe('zh-TW');
    expect(res.body.grounded).toBe(true);
    expect(res.body.citations).toEqual([{ chapter: '人力資源政策篇', section: '休假政策' }]);
    // 送交生成的脈絡含中英兩側
    expect(answerCalls[0].context[0].contentEn).toContain('medical certificate');
  });

  it('拒答的回應不含任何來源', async () => {
    await seedCorpus();
    const cookies = await loginAs();
    // 生成端即使回報了段落編號，沒有依據就不該附來源
    nextAnswer = {
      grounded: false,
      answer: '手冊中查不到此項規定，建議洽詢人資。',
      usedContextIndices: [0, 1],
    };

    const res = await request(app)
      .post('/api/handbook/ask')
      .set('Cookie', cookies)
      .send({ question: '可以帶寵物上班嗎？' });

    expect(res.status).toBe(200);
    expect(res.body.grounded).toBe(false);
    expect(res.body.citations).toEqual([]);
  });

  it('尚未匯入語料時回傳語料未就緒，不以空語料作答', async () => {
    const cookies = await loginAs();
    const res = await request(app)
      .post('/api/handbook/ask')
      .set('Cookie', cookies)
      .send({ question: '病假規定？' });

    expect(res.body.error.code).toBe('handbook_corpus_not_ready');
    // 沒有語料就不該去呼叫生成服務
    expect(answerCalls).toHaveLength(0);
  });

  it('未設定外部服務時同樣回報未就緒', async () => {
    await seedCorpus();
    const cookies = await loginAs();
    const res = await request(disabled.app)
      .get('/api/handbook/status')
      .set('Cookie', cookies)
      .send();

    expect(res.body).toEqual({ ready: false, corpus: null });
  });

  it('管理者看得到未就緒的原因，一般使用者看不到', async () => {
    /*
     * 原因分得出「供應商沒設定」與「語料沒匯入」，兩者的修法一個在部署平台、
     * 一個在本機指令。但它洩漏部署狀態，所以只給管理者。
     */
    await seedCorpus();
    const adminCookies = await loginAs('admin');
    const admin = await request(disabled.app)
      .get('/api/handbook/status')
      .set('Cookie', adminCookies);
    expect(admin.body.notReadyReason).toBe('provider_not_configured');

    const employeeCookies = await loginAs('employee');
    const employee = await request(disabled.app)
      .get('/api/handbook/status')
      .set('Cookie', employeeCookies);
    expect(employee.body).toEqual({ ready: false, corpus: null });
  });

  it('供應商設定完成但沒有語料時，管理者看到的是語料未匯入', async () => {
    const cookies = await loginAs('admin');
    const res = await request(app).get('/api/handbook/status').set('Cookie', cookies);
    expect(res.body.notReadyReason).toBe('corpus_not_imported');
  });

  it('語料就緒時回報匯入時間與區塊數', async () => {
    const corpus = await seedCorpus();
    const cookies = await loginAs();
    const res = await request(app).get('/api/handbook/status').set('Cookie', cookies);

    expect(res.body.ready).toBe(true);
    expect(res.body.corpus.chunkCount).toBe(2);
    expect(res.body.corpus.importedAt).toBe(corpus.importedAt.toISOString());
  });

  it('問句過長時回傳專用的錯誤代碼', async () => {
    await seedCorpus();
    const cookies = await loginAs();
    const res = await request(app)
      .post('/api/handbook/ask')
      .set('Cookie', cookies)
      .send({ question: '假'.repeat(HANDBOOK_QUESTION_MAX_LENGTH + 1) });

    // 不是一般的欄位驗證失敗——前端要能告訴使用者上限是多少
    expect(res.body.error.code).toBe('handbook_question_too_long');
    expect(res.body.error.params.maxLength).toBe(HANDBOOK_QUESTION_MAX_LENGTH);
  });

  it('外部服務失敗時回傳問答暫時不可用，其他功能不受影響', async () => {
    await seedCorpus();
    const cookies = await loginAs();
    embedFails = true;

    const res = await request(app)
      .post('/api/handbook/ask')
      .set('Cookie', cookies)
      .send({ question: '病假規定？' });

    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('handbook_service_unavailable');

    // 同一個程序裡的其他端點照常運作
    const settings = await request(app).get('/api/settings').set('Cookie', cookies);
    expect(settings.status).toBe(200);
  });
});
