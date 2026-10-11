import type { PrismaClient } from '@prisma/client';
import type { Env } from '../../config/env';
import type { Logger } from '../../lib/logger';
import { MailerBase, type RenderedMessage } from './mailer';

/**
 * 以 HTTP API 寄送郵件的實作（Resend）。
 *
 * 存在的理由是部署限制而非偏好：部分平台為防止濫發而封鎖對外 SMTP 連接埠
 * （25／465／587），在那類平台上 SMTP 無論如何設定都連不上，只有走 HTTPS 才寄得出去。
 *
 * 模板渲染與寄送紀錄由 MailerBase 統一處理，這裡只負責「把信交出去」。
 */

const ENDPOINT = 'https://api.resend.com/emails';

export interface ResendMailerDeps {
  prisma: PrismaClient;
  env: Env;
  logger: Logger;
  /** 供測試注入；預設使用全域 fetch */
  fetchImpl?: typeof fetch;
}

export class ResendMailer extends MailerBase {
  private readonly fetchImpl: typeof fetch;

  constructor({ prisma, env, logger, fetchImpl }: ResendMailerDeps) {
    super({ prisma, env, logger });
    this.fetchImpl = fetchImpl ?? fetch;
  }

  protected async deliver(message: RenderedMessage): Promise<void> {
    const response = await this.fetchImpl(ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.env.RESEND_API_KEY ?? ''}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: `${this.env.MAIL_FROM_NAME} <${this.env.MAIL_FROM_ADDRESS}>`,
        to: [message.to],
        subject: message.subject,
        text: message.text,
        ...(message.html ? { html: message.html } : {}),
      }),
      // 逾時與 SMTP 取同一個設定值，兩種管道的失敗時間一致
      signal: AbortSignal.timeout(this.env.MAIL_TIMEOUT_MS),
    });

    if (!response.ok) {
      /*
       * 連同回應內容一起拋出。未驗證自有網域時，寄給註冊信箱以外的收件者會得到 403，
       * 而那句訊息正是管理者需要看到的——它會經由 MailerBase 寫進寄送紀錄的錯誤欄位。
       * 只記狀態碼的話，管理者只會看到「403」而不知道該去驗證網域。
       */
      const detail = await response.text().catch(() => '');
      throw new Error(`Resend 回應 ${response.status}${detail ? `：${detail.slice(0, 500)}` : ''}`);
    }
  }
}
