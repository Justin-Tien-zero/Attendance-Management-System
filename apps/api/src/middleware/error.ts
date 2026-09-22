import { ErrorCode, type ApiErrorResponse } from '@ams/shared';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { AppError } from '../lib/app-error';

/** 未匹配到任何路由時回傳 NOT_FOUND，而非 Express 預設的 HTML 頁面。 */
export const notFoundHandler: RequestHandler = (_req, res) => {
  const body: ApiErrorResponse = { error: { code: ErrorCode.NOT_FOUND } };
  res.status(404).json(body);
};

/**
 * 統一錯誤處理。
 *
 * 已知的業務錯誤轉為其錯誤代碼；未預期的錯誤一律轉為通用代碼並記錄完整堆疊。
 * 回應中只有代碼與結構化參數，絕不含任何語言的敘述句 —— 顯示文字由前端翻譯。
 */
export function errorHandler(err: unknown, req: Request, res: Response, next: NextFunction): void {
  // 回應已開始送出時交回 Express 預設處理，避免重複寫入標頭
  if (res.headersSent) {
    next(err);
    return;
  }

  if (err instanceof AppError) {
    // 業務錯誤屬於預期流程，以 info 記錄即可，不需堆疊
    req.log?.info({ code: err.code, params: err.params }, '業務錯誤');
    const body: ApiErrorResponse = { error: err.toPayload() };
    res.status(err.status).json(body);
    return;
  }

  // 主體解析失敗（格式不正確的 JSON）視為驗證錯誤，而非伺服器錯誤
  if (isBodyParseError(err)) {
    req.log?.info('請求主體解析失敗');
    const body: ApiErrorResponse = { error: { code: ErrorCode.VALIDATION_FAILED } };
    res.status(400).json(body);
    return;
  }

  // 未預期的錯誤：記錄完整堆疊供排查，但對外只回傳通用代碼
  req.log?.error({ err }, '未預期的錯誤');
  const body: ApiErrorResponse = { error: { code: ErrorCode.INTERNAL_ERROR } };
  res.status(500).json(body);
}

function isBodyParseError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'type' in err &&
    (err as { type?: unknown }).type === 'entity.parse.failed'
  );
}

/**
 * 包裝非同步處理函式，讓拋出的錯誤能進入錯誤處理 middleware。
 * Express 4 不會自動捕捉 async handler 回傳的 rejected promise。
 */
export function asyncHandler<T extends RequestHandler>(handler: T): RequestHandler {
  return (req, res, next) => {
    void Promise.resolve(handler(req, res, next)).catch(next);
  };
}
