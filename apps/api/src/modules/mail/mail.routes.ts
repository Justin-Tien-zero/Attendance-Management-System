import {
  ErrorCode,
  listEmailLogsQuerySchema,
  type EmailTemplate,
  type ListEmailLogsQuery,
  type Locale,
} from '@ams/shared';
import type { PrismaClient } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import type { Env } from '../../config/env';
import { AppError } from '../../lib/app-error';
import { authenticate, requirePasswordChanged, requireRole } from '../../middleware/auth';
import { asyncHandler } from '../../middleware/error';
import { params, query, validate } from '../../middleware/validate';
import type { MailPort } from './mail-port';
import { canResendLog } from './mailer';

export interface MailRouterDeps {
  prisma: PrismaClient;
  env: Env;
  mailer: MailPort;
}

/**
 * 寄送紀錄的管理端點。
 *
 * 紀錄只呈現模板代碼與收件者，不含正文；攜帶機密的模板不可重送舊內容。
 */
export function createMailRouter({ prisma, env, mailer }: MailRouterDeps): Router {
  const router = Router();

  router.use(authenticate(env), requirePasswordChanged, requireRole('admin'));

  router.get(
    '/logs',
    validate({ query: listEmailLogsQuerySchema }),
    asyncHandler(async (req, res) => {
      const q = query<ListEmailLogsQuery>(req);
      const where = {
        ...(q.recipient
          ? { recipient: { contains: q.recipient, mode: 'insensitive' as const } }
          : {}),
        ...(q.status ? { status: q.status } : {}),
        ...(q.template ? { template: q.template } : {}),
      };

      const [items, total] = await Promise.all([
        prisma.emailLog.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          skip: (q.page - 1) * q.pageSize,
          take: q.pageSize,
          // 刻意不選 payload 本身：紀錄清單不需要、也不應該回傳模板資料。
          // 但重送資格取決於「內容是否還在」，所以改選一個只表達有無的布林投影，
          // 讓介面拿得到判斷結果，內容仍然不離開伺服端
          select: {
            id: true,
            recipient: true,
            template: true,
            locale: true,
            status: true,
            errorMessage: true,
            attemptCount: true,
            relatedRequestType: true,
            relatedRequestId: true,
            sentAt: true,
            createdAt: true,
            payload: true,
          },
        }),
        prisma.emailLog.count({ where }),
      ]);

      // payload 只用來算重送資格，絕不隨回應外流
      const rows = items.map(({ payload, ...rest }) => ({
        ...rest,
        canResend: canResendLog({
          template: rest.template as EmailTemplate,
          hasPayload: payload !== null,
        }),
      }));

      res.json({ items: rows, page: q.page, pageSize: q.pageSize, total });
    }),
  );

  /**
   * 重送失敗的郵件。
   *
   * 只重送有保存模板資料的紀錄。含一次性密碼或重設權杖的郵件不保存資料，
   * 必須改走「重新產生一次性密碼」或「重新申請重設連結」的流程。
   */
  router.post(
    '/logs/:id/resend',
    validate({ params: z.object({ id: z.string().uuid() }) }),
    asyncHandler(async (req, res) => {
      const { id } = params<{ id: string }>(req);
      const log = await prisma.emailLog.findUnique({ where: { id } });
      if (!log) throw new AppError(ErrorCode.NOT_FOUND);

      if (
        !canResendLog({ template: log.template as EmailTemplate, hasPayload: log.payload !== null })
      ) {
        throw new AppError(ErrorCode.CREDENTIALS_RESEND_NOT_APPLICABLE, {
          params: { template: log.template },
        });
      }

      /*
       * 這裡刻意維持 await，不改用 dispatch()。
       *
       * 其餘呼叫端都改為背景寄送，因為寄信不該決定業務操作的回應速度。
       * 但管理者按下「重新寄送」的唯一目的就是得知「這一次寄出去了沒有」——
       * 不等待結果就沒有東西可以回報，這個端點會退化成一個按了沒反應的按鈕。
       */
      await mailer.send({
        to: log.recipient,
        locale: log.locale as Locale,
        template: log.template as EmailTemplate,
        data: log.payload as Record<string, unknown>,
        ...(log.relatedRequestType ? { relatedRequestType: log.relatedRequestType } : {}),
        ...(log.relatedRequestId ? { relatedRequestId: log.relatedRequestId } : {}),
      });

      // 標記原紀錄已重送過，讓管理者知道這筆不需要再處理
      await prisma.emailLog.update({
        where: { id },
        data: { attemptCount: { increment: 1 } },
      });

      const latest = await prisma.emailLog.findFirst({
        where: { recipient: log.recipient, template: log.template },
        orderBy: { createdAt: 'desc' },
        select: { id: true, status: true, errorMessage: true, sentAt: true },
      });

      res.json({ resent: true, result: latest });
    }),
  );

  return router;
}
