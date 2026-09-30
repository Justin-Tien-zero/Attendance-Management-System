import type { EmailTemplate, Locale } from '@ams/shared';
import type { PrismaClient } from '@prisma/client';
import nodemailer, { type Transporter } from 'nodemailer';
import type { Env } from '../../config/env';
import type { Logger } from '../../lib/logger';
import type { MailPort, OutgoingMail } from './mail-port';
import { renderTemplate, type TemplateData } from './templates';

/**
 * 以 SMTP 寄送郵件的實作。
 *
 * 兩個不可違反的規則：
 *   1. 寄送失敗絕不往上拋。呼叫端的業務交易已經提交，使用者建立成功但通知
 *      寄不出去時，使用者必須保留；失敗只記錄並供管理者重送。
 *   2. 寄送紀錄只存模板代碼與收件者，絕不存正文 —— 一次性密碼與重設權杖
 *      不得落地。
 */

export interface SmtpMailerDeps {
  prisma: PrismaClient;
  env: Env;
  logger: Logger;
  /** 供測試注入替代的傳輸層 */
  transporter?: Transporter;
}

/**
 * 攜帶機密的模板。這些郵件的內容含一次性密碼或重設權杖，
 * 寄送紀錄一律不保存其資料，因此也無法重送舊內容。
 */
const SECRET_BEARING_TEMPLATES: readonly EmailTemplate[] = [
  'account_credentials',
  'password_reset',
];

export function carriesSecret(template: EmailTemplate): boolean {
  return SECRET_BEARING_TEMPLATES.includes(template);
}

/**
 * 這筆寄送紀錄能不能重送。
 *
 * 兩個條件缺一不可：模板不攜帶機密（機密模板的內容一律不落地），
 * 且該筆紀錄仍保有當初的模板資料（沒有資料就無從重新產生內容）。
 *
 * 清單與重送端點共用這個函式：清單用它回報每筆的可否重送，重送端點用它做最終阻擋。
 * 兩邊若各自寫一次條件，日後新增模板時會漂移，介面會顯示一個按下去必被擋的按鈕。
 */
export function canResendLog(input: { template: EmailTemplate; hasPayload: boolean }): boolean {
  if (carriesSecret(input.template)) return false;
  return input.hasPayload;
}

export class SmtpMailer implements MailPort {
  private readonly prisma: PrismaClient;
  private readonly env: Env;
  private readonly logger: Logger;
  private transporter: Transporter | null;

  constructor({ prisma, env, logger, transporter }: SmtpMailerDeps) {
    this.prisma = prisma;
    this.env = env;
    this.logger = logger;
    this.transporter = transporter ?? null;
  }

  private getTransporter(): Transporter {
    if (!this.transporter) {
      this.transporter = nodemailer.createTransport({
        host: this.env.SMTP_HOST,
        port: this.env.SMTP_PORT,
        secure: this.env.SMTP_SECURE,
        // 開發用收信匣不需認證，帳號留空時不帶 auth
        ...(this.env.SMTP_USER
          ? { auth: { user: this.env.SMTP_USER, pass: this.env.SMTP_PASSWORD } }
          : {}),
      });
    }
    return this.transporter;
  }

  async send(mail: OutgoingMail): Promise<void> {
    const { rendered, locale } = renderTemplate(
      mail.template,
      mail.data as TemplateData[EmailTemplate],
      mail.locale,
      this.env.DEFAULT_LOCALE as Locale,
    );

    try {
      await this.getTransporter().sendMail({
        from: { name: this.env.MAIL_FROM_NAME, address: this.env.MAIL_FROM_ADDRESS },
        to: mail.to,
        subject: rendered.subject,
        text: rendered.text,
        html: rendered.html,
      });

      await this.record(mail, locale, 'sent', null);
      this.logger.info({ template: mail.template, to: mail.to, locale }, '郵件已寄出');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await this.record(mail, locale, 'failed', message);
      // 刻意吞下：業務交易已提交，不可因寄信失敗而回滾
      this.logger.error({ template: mail.template, to: mail.to, err: error }, '郵件寄送失敗');
    }
  }

  /** 寫入寄送紀錄。紀錄本身失敗也不得影響呼叫端。 */
  private async record(
    mail: OutgoingMail,
    locale: Locale,
    status: 'sent' | 'failed',
    errorMessage: string | null,
  ): Promise<void> {
    try {
      await this.prisma.emailLog.create({
        data: {
          recipient: mail.to,
          template: mail.template,
          locale,
          status,
          errorMessage: errorMessage?.slice(0, 1000) ?? null,
          sentAt: status === 'sent' ? new Date() : null,
          relatedRequestType: mail.relatedRequestType ?? null,
          relatedRequestId: mail.relatedRequestId ?? null,
          // 含機密的模板不保存資料，避免密碼與權杖落地
          payload: carriesSecret(mail.template) ? undefined : (mail.data as object),
        },
      });
    } catch (error) {
      this.logger.error({ err: error }, '寫入郵件寄送紀錄失敗');
    }
  }
}

/**
 * 不實際寄送的實作，供測試與不需通知的情境使用。
 * 會記下所有呼叫，讓測試能斷言「這個流程應該寄出哪一封信」。
 */
export class RecordingMailer implements MailPort {
  readonly sent: OutgoingMail[] = [];

  async send(mail: OutgoingMail): Promise<void> {
    this.sent.push(mail);
  }

  /** 取出最後一封寄給指定收件者的信。 */
  lastTo(recipient: string): OutgoingMail | undefined {
    return [...this.sent].reverse().find((m) => m.to === recipient);
  }

  clear(): void {
    this.sent.length = 0;
  }
}
