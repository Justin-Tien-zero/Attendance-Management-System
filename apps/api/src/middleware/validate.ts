import { ErrorCode, type ErrorParamValue, type FieldIssue } from '@ams/shared';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { z } from 'zod';
import { AppError } from '../lib/app-error';

/**
 * 請求驗證 middleware。
 *
 * 以 packages/shared 的 zod schema 驗證請求，失敗時拋出帶有欄位層級問題清單的
 * VALIDATION_FAILED。每個欄位問題只含欄位路徑、規則代碼與參數，不含顯示文字。
 *
 * 解析後的值放在 req.validated，而非覆寫 req.body/req.query：後者在 Express 5
 * 之後為唯讀，且保留原值有助於除錯。
 */

export interface ValidationSchemas {
  body?: z.ZodTypeAny;
  query?: z.ZodTypeAny;
  params?: z.ZodTypeAny;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      validated?: {
        body?: unknown;
        query?: unknown;
        params?: unknown;
      };
    }
  }
}

/** 將 zod 的 issue 轉為穩定的欄位問題代碼。 */
function toFieldIssue(issue: z.ZodIssue, source: keyof ValidationSchemas): FieldIssue {
  const path = issue.path.length > 0 ? issue.path.join('.') : source;
  const params: Record<string, ErrorParamValue> = {};

  switch (issue.code) {
    case z.ZodIssueCode.invalid_type:
      if (issue.received === 'undefined') {
        return { field: path, code: 'required' };
      }
      params.expected = issue.expected;
      params.received = issue.received;
      return { field: path, code: 'invalid_type', params };

    case z.ZodIssueCode.too_small:
      params.minimum = Number(issue.minimum);
      params.inclusive = issue.inclusive;
      return { field: path, code: `too_small_${issue.type}`, params };

    case z.ZodIssueCode.too_big:
      params.maximum = Number(issue.maximum);
      params.inclusive = issue.inclusive;
      return { field: path, code: `too_big_${issue.type}`, params };

    case z.ZodIssueCode.invalid_string:
      return {
        field: path,
        code:
          typeof issue.validation === 'string' ? `invalid_${issue.validation}` : 'invalid_string',
      };

    case z.ZodIssueCode.invalid_enum_value:
      params.options = issue.options.map(String);
      return { field: path, code: 'invalid_enum_value', params };

    case z.ZodIssueCode.unrecognized_keys:
      params.keys = issue.keys;
      return { field: path, code: 'unrecognized_keys', params };

    case z.ZodIssueCode.custom:
      return { field: path, code: 'invalid_value' };

    default:
      return { field: path, code: 'invalid_value' };
  }
}

export function validate(schemas: ValidationSchemas): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    const fields: FieldIssue[] = [];
    const validated: NonNullable<Request['validated']> = {};

    for (const source of ['params', 'query', 'body'] as const) {
      const schema = schemas[source];
      if (!schema) continue;

      const result = schema.safeParse(req[source]);
      if (result.success) {
        validated[source] = result.data;
      } else {
        for (const issue of result.error.issues) {
          fields.push(toFieldIssue(issue, source));
        }
      }
    }

    if (fields.length > 0) {
      next(new AppError(ErrorCode.VALIDATION_FAILED, { fields }));
      return;
    }

    req.validated = validated;
    next();
  };
}

/** 取出已驗證的請求主體，並帶上正確的型別。 */
export function body<T>(req: Request): T {
  return req.validated?.body as T;
}

/** 取出已驗證的查詢參數。 */
export function query<T>(req: Request): T {
  return req.validated?.query as T;
}

/** 取出已驗證的路徑參數。 */
export function params<T>(req: Request): T {
  return req.validated?.params as T;
}
