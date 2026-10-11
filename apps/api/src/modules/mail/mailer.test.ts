import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import type { Env } from '../../config/env';
import type { Logger } from '../../lib/logger';
import { createMailer } from './create-mailer';
import { SmtpMailer } from './mailer';
import { ResendMailer } from './resend-mailer';

/** 只實作本檔案用得到的部分，避免為了測試而拖進整個 Prisma。 */
function fakeDeps(overrides: Partial<Env> = {}) {
  const created: Record<string, unknown>[] = [];
  const prisma = {
    emailLog: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        created.push(data);
        return data;
      }),
    },
  } as unknown as PrismaClient;

  const logger = {
    info: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
  } as unknown as Logger;

  const env = {
    MAIL_PROVIDER: 'resend',
    RESEND_API_KEY: 're_test',
    MAIL_TIMEOUT_MS: 10_000,
    MAIL_FROM_NAME: '出缺勤管理系統',
    MAIL_FROM_ADDRESS: 'no-reply@example.com',
    DEFAULT_LOCALE: 'zh-TW',
    APP_BASE_URL: 'https://example.com',
    SMTP_HOST: 'mailpit',
    SMTP_PORT: 1025,
    SMTP_SECURE: false,
    SMTP_USER: '',
    SMTP_PASSWORD: '',
    ...overrides,
  } as unknown as Env;

  return { prisma, logger, env, created };
}

/** 一封不攜帶機密的信，用來觀察寄送紀錄。 */
const mail = {
  to: 'someone@example.com',
  locale: 'zh-TW' as const,
  template: 'deputy_invitation' as const,
  data: {
    deputyName: '代理人',
    requesterName: '申請人',
    period: '2026-01-01 ~ 2026-01-02',
    respondUrl: 'https://example.com/deputy',
  },
};

describe('createMailer', () => {
  it('依 MAIL_PROVIDER 選出對應的實作', () => {
    const smtp = fakeDeps({ MAIL_PROVIDER: 'smtp' } as Partial<Env>);
    expect(createMailer(smtp)).toBeInstanceOf(SmtpMailer);

    const resend = fakeDeps({ MAIL_PROVIDER: 'resend' } as Partial<Env>);
    expect(createMailer(resend)).toBeInstanceOf(ResendMailer);
  });
});

describe('ResendMailer', () => {
  it('寄送成功時紀錄為 sent', async () => {
    const deps = fakeDeps();
    const fetchImpl = vi.fn(async () => new Response('{}', { status: 200 }));
    await new ResendMailer({ ...deps, fetchImpl: fetchImpl as unknown as typeof fetch }).send(mail);

    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(deps.created).toHaveLength(1);
    expect(deps.created[0].status).toBe('sent');
    expect(deps.created[0].recipient).toBe('someone@example.com');
  });

  it('非 2xx 時紀錄為 failed，且錯誤訊息保留回應內容', async () => {
    const deps = fakeDeps();
    // 未驗證網域時真實會出現的回應，管理者必須從寄送紀錄看得出原因
    const body = '{"message":"You can only send testing emails to your own email address"}';
    const fetchImpl = vi.fn(async () => new Response(body, { status: 403 }));
    await new ResendMailer({ ...deps, fetchImpl: fetchImpl as unknown as typeof fetch }).send(mail);

    expect(deps.created).toHaveLength(1);
    expect(deps.created[0].status).toBe('failed');
    expect(String(deps.created[0].errorMessage)).toContain('403');
    expect(String(deps.created[0].errorMessage)).toContain('your own email address');
  });

  it('逾時時紀錄為 failed 而非往上拋', async () => {
    const deps = fakeDeps();
    const fetchImpl = vi.fn(async () => {
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    });

    // 寄信失敗絕不可往上拋：呼叫端的業務交易已經提交
    await expect(
      new ResendMailer({ ...deps, fetchImpl: fetchImpl as unknown as typeof fetch }).send(mail),
    ).resolves.toBeUndefined();

    expect(deps.created).toHaveLength(1);
    expect(deps.created[0].status).toBe('failed');
    expect(String(deps.created[0].errorMessage)).toContain('timeout');
  });

  it('攜帶機密的模板不把內容寫進寄送紀錄', async () => {
    const deps = fakeDeps();
    const fetchImpl = vi.fn(async () => new Response('{}', { status: 200 }));
    await new ResendMailer({ ...deps, fetchImpl: fetchImpl as unknown as typeof fetch }).send({
      to: 'new@example.com',
      locale: 'zh-TW',
      template: 'account_credentials',
      data: {
        name: '新人',
        email: 'new@example.com',
        temporaryPassword: 'S3cretPassw0rd',
        loginUrl: 'https://example.com/login',
      },
    });

    expect(deps.created[0].status).toBe('sent');
    // 這條規則由 MailerBase 單一來源決定，新增管道不得各自重寫
    expect(deps.created[0].payload).toBeUndefined();
    expect(JSON.stringify(deps.created[0])).not.toContain('S3cretPassw0rd');
  });
});

describe('SmtpMailer', () => {
  it('以 MAIL_TIMEOUT_MS 設定三種逾時，不沿用預設的兩分鐘', async () => {
    const deps = fakeDeps({ MAIL_PROVIDER: 'smtp', MAIL_TIMEOUT_MS: 7000 } as Partial<Env>);
    const sendMail = vi.fn(async () => ({}));
    const options: Record<string, unknown>[] = [];
    const nodemailer = await import('nodemailer');
    const spy = vi
      .spyOn(nodemailer.default, 'createTransport')
      .mockImplementation((opts: unknown) => {
        options.push(opts as Record<string, unknown>);
        return { sendMail } as never;
      });

    await new SmtpMailer(deps).send(mail);

    expect(options[0].connectionTimeout).toBe(7000);
    expect(options[0].greetingTimeout).toBe(7000);
    expect(options[0].socketTimeout).toBe(7000);
    spy.mockRestore();
  });
});
