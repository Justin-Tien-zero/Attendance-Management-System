import {
  ErrorCode,
  Role,
  HANDBOOK_QUESTION_MAX_LENGTH,
  handbookAskSchema,
  type HandbookAskInput,
} from '@ams/shared';
import type { PrismaClient } from '@prisma/client';
import { Router, type RequestHandler } from 'express';
import type { Env } from '../../config/env';
import { AppError } from '../../lib/app-error';
import type { Logger } from '../../lib/logger';
import { authenticate, requirePasswordChanged } from '../../middleware/auth';
import { asyncHandler } from '../../middleware/error';
import { body, validate } from '../../middleware/validate';
import { createHandbookPorts, type HandbookPorts } from './create-ports';
import { HandbookService } from './handbook.service';

export interface HandbookRouterDeps {
  prisma: PrismaClient;
  env: Env;
  logger: Logger;
  /** 未提供時依環境變數建立；整合測試據此注入假的外部服務 */
  handbookPorts?: HandbookPorts | null;
}

/**
 * 問句長度先於 schema 驗證檢查。
 *
 * 走 schema 的話過長會變成一般的欄位驗證失敗，使用者看到的是制式訊息；
 * 這個情境值得自己的錯誤代碼，前端才能明確告知上限是多少。
 */
const rejectLongQuestion: RequestHandler = (req, _res, next) => {
  const question: unknown = (req.body as Record<string, unknown> | undefined)?.question;
  const length = typeof question === 'string' ? question.trim().length : 0;
  if (length > HANDBOOK_QUESTION_MAX_LENGTH) {
    next(
      new AppError(ErrorCode.HANDBOOK_QUESTION_TOO_LONG, {
        params: { maxLength: HANDBOOK_QUESTION_MAX_LENGTH, length },
      }),
    );
    return;
  }
  next();
};

/** 員工手冊問答。內容僅限已登入者取得。 */
export function createHandbookRouter({
  prisma,
  env,
  logger,
  handbookPorts,
}: HandbookRouterDeps): Router {
  const router = Router();
  const service = new HandbookService({
    prisma,
    logger,
    ports: handbookPorts === undefined ? createHandbookPorts(env) : handbookPorts,
    topK: env.HANDBOOK_TOP_K,
  });

  // 手冊載有薪酬級距與法定給付，未登入者不得取得任何內容
  router.use(authenticate(env), requirePasswordChanged);

  router.get(
    '/status',
    asyncHandler(async (req, res) => {
      // 未就緒的原因只給管理者：它洩漏部署狀態，而一般使用者既看不懂也處理不了
      res.json(await service.status(req.auth?.role === Role.ADMIN));
    }),
  );

  router.post(
    '/ask',
    rejectLongQuestion,
    validate({ body: handbookAskSchema }),
    asyncHandler(async (req, res) => {
      const { question } = body<HandbookAskInput>(req);
      res.json(await service.ask(question));
    }),
  );

  return router;
}
