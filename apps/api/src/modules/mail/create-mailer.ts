import type { PrismaClient } from '@prisma/client';
import type { Env } from '../../config/env';
import type { Logger } from '../../lib/logger';
import type { MailPort } from './mail-port';
import { SmtpMailer } from './mailer';
import { ResendMailer } from './resend-mailer';
import { assertNever } from '../../lib/exhaustive';

/**
 * 依設定選出寄信管道。
 *
 * 管道由 MAIL_PROVIDER 明確指定，不以「有沒有金鑰」推測——隱式判斷會讓金鑰變數名
 * 打錯時靜默退回另一個管道，而在封鎖 SMTP 的平台上那等於完全寄不出信卻看不出原因。
 * 必要設定的缺漏已在 env.ts 的啟動驗證擋下，這裡只負責選型。
 */
export function createMailer(deps: { prisma: PrismaClient; env: Env; logger: Logger }): MailPort {
  switch (deps.env.MAIL_PROVIDER) {
    case 'smtp':
      return new SmtpMailer(deps);
    case 'resend':
      return new ResendMailer(deps);
    default:
      // 新增第四種管道時，漏改這裡會在 typecheck 失敗，而不是在執行期才發現
      return assertNever(deps.env.MAIL_PROVIDER);
  }
}
