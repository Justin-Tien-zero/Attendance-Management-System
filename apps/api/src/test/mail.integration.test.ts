import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app';
import { createLogger } from '../lib/logger';
import { hashPassword } from '../lib/password';
import { SmtpMailer } from '../modules/mail/mailer';
import { cookieHeader } from './app-fixture';
import { closeTestPrisma, getTestPrisma, resetDatabase } from './db';
import { testEnv } from './env-fixture';
import { createUser, createWorkSchedule } from './factories';

/**
 * 以可控的假傳輸層測試真正的 SmtpMailer：
 * 驗證寄送紀錄的內容、機密不落地，以及寄送失敗不往上拋。
 */

const env = testEnv();
const prisma = getTestPrisma();
const logger = createLogger(env);

const sendMail = vi.fn();
const transporter = { sendMail } as never;
const mailer = new SmtpMailer({ prisma, env, logger, transporter });
const app = createApp({ env, logger, prisma, mailer });

const PASSWORD = 'Passw0rd';

/** 一組不含機密的模板資料，供多個案例重複使用。 */
const approvalData = {
  approverName: '林主管',
  requesterName: '王小明',
  requestKind: 'leave' as const,
  leaveTypeName: '特休',
  period: '2026年03月02日',
  duration: '8 小時',
  requestUrl: 'http://localhost:3000/leaves/1',
};

const deputyData = {
  deputyName: '陳同事',
  requesterName: '王小明',
  period: '2026年03月02日 - 2026年03月06日',
  respondUrl: 'http://localhost:3000/deputies/1',
};

async function createAdminCookies() {
  const schedule = await createWorkSchedule(prisma);
  const admin = await createUser(prisma, { role: 'admin', workScheduleId: schedule.id });
  await prisma.user.update({
    where: { id: admin.id },
    data: { passwordHash: await hashPassword(PASSWORD) },
  });
  const res = await request(app)
    .post('/api/auth/login')
    .send({ email: admin.email, password: PASSWORD });
  return cookieHeader(res.headers);
}

beforeEach(async () => {
  await resetDatabase(prisma);
  sendMail.mockReset();
  sendMail.mockResolvedValue({ messageId: 'test' });
});

afterAll(async () => {
  await closeTestPrisma();
});

describe('寄信服務', () => {
  it('成功寄送後記錄狀態與收件者', async () => {
    await mailer.send({
      to: 'user@example.com',
      locale: 'zh-TW',
      template: 'deputy_invitation',
      data: deputyData,
    });

    const log = await prisma.emailLog.findFirstOrThrow();
    expect(log.status).toBe('sent');
    expect(log.recipient).toBe('user@example.com');
    expect(log.template).toBe('deputy_invitation');
    expect(log.locale).toBe('zh-TW');
    expect(log.sentAt).not.toBeNull();
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  it('依收件者語系選擇模板', async () => {
    await mailer.send({
      to: 'en@example.com',
      locale: 'en',
      template: 'deputy_invitation',
      data: deputyData,
    });
    expect(sendMail.mock.calls[0]![0].subject).toContain('Deputy request');

    await mailer.send({
      to: 'zh@example.com',
      locale: 'zh-TW',
      template: 'deputy_invitation',
      data: deputyData,
    });
    expect(sendMail.mock.calls[1]![0].subject).toContain('代理邀請');
  });

  it('收件者無語系偏好時套用系統預設語系', async () => {
    await mailer.send({
      to: 'unknown@example.com',
      locale: null,
      template: 'deputy_invitation',
      data: deputyData,
    });

    const log = await prisma.emailLog.findFirstOrThrow();
    expect(log.locale).toBe(env.DEFAULT_LOCALE);
  });

  it('每封信都同時具備純文字與 HTML 版本', async () => {
    await mailer.send({
      to: 'user@example.com',
      locale: 'zh-TW',
      template: 'password_reset',
      data: { name: '王小明', resetUrl: 'http://localhost:3000/r?token=x', expiresInHours: 2 },
    });

    const sent = sendMail.mock.calls[0]![0];
    expect(typeof sent.text).toBe('string');
    expect(sent.text.length).toBeGreaterThan(0);
    expect(typeof sent.html).toBe('string');
  });

  it('寄送失敗不往上拋，並記錄失敗原因', async () => {
    sendMail.mockRejectedValueOnce(new Error('SMTP 連線遭拒'));

    await expect(
      mailer.send({
        to: 'user@example.com',
        locale: 'zh-TW',
        template: 'deputy_invitation',
        data: deputyData,
      }),
    ).resolves.toBeUndefined();

    const log = await prisma.emailLog.findFirstOrThrow();
    expect(log.status).toBe('failed');
    expect(log.errorMessage).toContain('SMTP');
    expect(log.sentAt).toBeNull();
  });

  it('含一次性密碼的模板不保存模板資料', async () => {
    await mailer.send({
      to: 'newuser@example.com',
      locale: 'zh-TW',
      template: 'account_credentials',
      data: {
        name: '新人',
        email: 'newuser@example.com',
        temporaryPassword: 'Ab3xYz9k',
        loginUrl: 'http://localhost:3000/login',
      },
    });

    const log = await prisma.emailLog.findFirstOrThrow();
    expect(log.payload).toBeNull();
    expect(JSON.stringify(log)).not.toContain('Ab3xYz9k');
  });

  it('含重設權杖的模板不保存模板資料', async () => {
    await mailer.send({
      to: 'user@example.com',
      locale: 'zh-TW',
      template: 'password_reset',
      data: {
        name: '王小明',
        resetUrl: 'http://localhost:3000/reset-password?token=secret-token',
        expiresInHours: 2,
      },
    });

    const log = await prisma.emailLog.findFirstOrThrow();
    expect(log.payload).toBeNull();
    expect(JSON.stringify(log)).not.toContain('secret-token');
  });

  it('不含機密的模板保存資料以供重送', async () => {
    await mailer.send({
      to: 'approver@example.com',
      locale: 'zh-TW',
      template: 'approval_pending',
      data: approvalData,
      relatedRequestType: 'leave',
      relatedRequestId: '11111111-1111-4111-8111-111111111111',
    });

    const log = await prisma.emailLog.findFirstOrThrow();
    expect(log.payload).not.toBeNull();
    expect(log.relatedRequestType).toBe('leave');
  });
});

describe('寄送紀錄管理', () => {
  it('管理者可依收件者與狀態篩選查詢', async () => {
    const cookies = await createAdminCookies();

    sendMail.mockRejectedValueOnce(new Error('失敗'));
    await mailer.send({
      to: 'fail@example.com',
      locale: 'zh-TW',
      template: 'approval_pending',
      data: approvalData,
    });
    await mailer.send({
      to: 'ok@example.com',
      locale: 'zh-TW',
      template: 'approval_pending',
      data: approvalData,
    });

    const failed = await request(app)
      .get('/api/mail/logs')
      .query({ status: 'failed' })
      .set('Cookie', cookies);
    expect(failed.status).toBe(200);
    expect(failed.body.items).toHaveLength(1);
    expect(failed.body.items[0].recipient).toBe('fail@example.com');

    const byRecipient = await request(app)
      .get('/api/mail/logs')
      .query({ recipient: 'ok@' })
      .set('Cookie', cookies);
    expect(byRecipient.body.items).toHaveLength(1);
  });

  it('紀錄清單不回傳模板資料', async () => {
    const cookies = await createAdminCookies();
    await mailer.send({
      to: 'a@example.com',
      locale: 'zh-TW',
      template: 'approval_pending',
      data: approvalData,
    });

    const res = await request(app).get('/api/mail/logs').set('Cookie', cookies);
    expect(res.body.items[0].payload).toBeUndefined();
  });

  it('重送失敗的郵件後狀態更新為成功', async () => {
    const cookies = await createAdminCookies();

    sendMail.mockRejectedValueOnce(new Error('暫時性失敗'));
    await mailer.send({
      to: 'retry@example.com',
      locale: 'zh-TW',
      template: 'approval_pending',
      data: approvalData,
    });

    const failedLog = await prisma.emailLog.findFirstOrThrow({ where: { status: 'failed' } });

    const res = await request(app)
      .post('/api/mail/logs/' + failedLog.id + '/resend')
      .set('Cookie', cookies);

    expect(res.status).toBe(200);
    expect(res.body.resent).toBe(true);
    expect(res.body.result.status).toBe('sent');

    const logs = await prisma.emailLog.findMany({ where: { recipient: 'retry@example.com' } });
    expect(logs).toHaveLength(2);
    expect(logs.some((l) => l.status === 'sent')).toBe(true);
  });

  it('含機密的郵件不可重送舊內容', async () => {
    const cookies = await createAdminCookies();

    sendMail.mockRejectedValueOnce(new Error('失敗'));
    await mailer.send({
      to: 'newuser@example.com',
      locale: 'zh-TW',
      template: 'account_credentials',
      data: {
        name: '新人',
        email: 'newuser@example.com',
        temporaryPassword: 'Ab3xYz9k',
        loginUrl: 'http://localhost:3000/login',
      },
    });

    const log = await prisma.emailLog.findFirstOrThrow({
      where: { template: 'account_credentials' },
    });
    const res = await request(app)
      .post('/api/mail/logs/' + log.id + '/resend')
      .set('Cookie', cookies);

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('credentials_resend_not_applicable');
  });

  it('清單逐筆回報可否重送，機密模板為 false', async () => {
    const cookies = await createAdminCookies();

    await mailer.send({
      to: 'approver@example.com',
      locale: 'zh-TW',
      template: 'approval_pending',
      data: approvalData,
    });
    await mailer.send({
      to: 'newuser@example.com',
      locale: 'zh-TW',
      template: 'account_credentials',
      data: {
        name: '新人',
        email: 'newuser@example.com',
        temporaryPassword: 'Ab3xYz9k',
        loginUrl: 'http://localhost:3000/login',
      },
    });

    const res = await request(app).get('/api/mail/logs').set('Cookie', cookies);
    expect(res.status).toBe(200);

    const byTemplate = Object.fromEntries(
      res.body.items.map((i: { template: string; canResend: boolean }) => [
        i.template,
        i.canResend,
      ]),
    );
    expect(byTemplate.approval_pending).toBe(true);
    expect(byTemplate.account_credentials).toBe(false);

    // 算得出可否重送，但郵件內容仍不得離開伺服端
    for (const item of res.body.items) expect(item.payload).toBeUndefined();
    expect(JSON.stringify(res.body)).not.toContain('Ab3xYz9k');
  });

  it('可依模板篩選，且與狀態條件同時生效', async () => {
    const cookies = await createAdminCookies();

    sendMail.mockRejectedValueOnce(new Error('失敗'));
    await mailer.send({
      to: 'fail@example.com',
      locale: 'zh-TW',
      template: 'approval_pending',
      data: approvalData,
    });
    await mailer.send({
      to: 'ok@example.com',
      locale: 'zh-TW',
      template: 'approval_pending',
      data: approvalData,
    });
    await mailer.send({
      to: 'deputy@example.com',
      locale: 'zh-TW',
      template: 'deputy_invitation',
      data: deputyData,
    });

    const byTemplate = await request(app)
      .get('/api/mail/logs')
      .query({ template: 'approval_pending' })
      .set('Cookie', cookies);
    expect(byTemplate.body.items).toHaveLength(2);

    const combined = await request(app)
      .get('/api/mail/logs')
      .query({ template: 'approval_pending', status: 'failed' })
      .set('Cookie', cookies);
    expect(combined.body.items).toHaveLength(1);
    expect(combined.body.items[0].recipient).toBe('fail@example.com');
  });

  it('無效的模板參數被拒，而非靜默回傳空清單', async () => {
    const cookies = await createAdminCookies();
    const res = await request(app)
      .get('/api/mail/logs')
      .query({ template: 'approval_pendign' })
      .set('Cookie', cookies);
    expect(res.status).toBe(400);
  });

  it('一般使用者無法查詢寄送紀錄', async () => {
    const schedule = await createWorkSchedule(prisma);
    const user = await createUser(prisma, { workScheduleId: schedule.id });
    await prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: await hashPassword(PASSWORD) },
    });
    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: user.email, password: PASSWORD });

    const res = await request(app).get('/api/mail/logs').set('Cookie', cookieHeader(login.headers));
    expect(res.status).toBe(403);
  });
});
