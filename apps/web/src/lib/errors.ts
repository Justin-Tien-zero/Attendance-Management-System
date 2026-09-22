import { isApiErrorResponse, type ApiErrorPayload, type FieldIssue } from '@ams/shared';
import type { TFunction } from 'i18next';

/**
 * 錯誤代碼到語系訊息的對照。
 *
 * 伺服端只回傳代碼與參數；這裡是唯一把它變成人類可讀文字的地方。
 */

export function messageForError(t: TFunction, payload: ApiErrorPayload): string {
  return t('errors:' + payload.code, {
    ...(payload.params ?? {}),
    defaultValue: t('errors:internal_error'),
  });
}

export function messageForField(t: TFunction, issue: FieldIssue): string {
  return t('errors:field.' + issue.code, {
    ...(issue.params ?? {}),
    defaultValue: t('errors:field.invalid_value'),
  });
}

/** 從任意錯誤（axios 錯誤、Error、未知）取出 API 錯誤 payload。 */
export function extractApiError(error: unknown): ApiErrorPayload | null {
  const data = (error as { response?: { data?: unknown } })?.response?.data;
  if (isApiErrorResponse(data)) return data.error;
  return null;
}

/** 通用的錯誤訊息推導：API 錯誤依代碼翻譯，其餘視為連線問題。 */
export function describeError(t: TFunction, error: unknown): string {
  const api = extractApiError(error);
  if (api) return messageForError(t, api);
  return t('common:message.networkError');
}

/** 將欄位層級問題轉為 { 欄位: 訊息 }，供表單逐欄顯示。 */
export function fieldErrorMap(t: TFunction, error: unknown): Record<string, string> {
  const api = extractApiError(error);
  const result: Record<string, string> = {};
  for (const issue of api?.fields ?? []) {
    if (!result[issue.field]) result[issue.field] = messageForField(t, issue);
  }
  return result;
}
