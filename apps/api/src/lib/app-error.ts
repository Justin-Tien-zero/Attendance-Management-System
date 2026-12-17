import {
  ErrorCode,
  type ApiErrorPayload,
  type ErrorParamValue,
  type FieldIssue,
} from '@ams/shared';

/**
 * 業務錯誤。
 *
 * 只攜帶錯誤代碼與結構化參數，不攜帶任何顯示文字。顯示訊息由前端以代碼查語系
 * 字典後代入參數產生，這是雙語能只在前端解決的前提。
 *
 * message 僅供伺服端日誌辨識，不會出現在 API 回應中。
 */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly params?: Record<string, ErrorParamValue>;
  readonly fields?: FieldIssue[];

  constructor(
    code: ErrorCode,
    options: {
      status?: number;
      params?: Record<string, ErrorParamValue>;
      fields?: FieldIssue[];
      cause?: unknown;
    } = {},
  ) {
    super(code, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'AppError';
    this.code = code;
    this.status = options.status ?? statusForCode(code);
    if (options.params) this.params = options.params;
    if (options.fields) this.fields = options.fields;
  }

  /** 轉為 API 回應的 payload。 */
  toPayload(): ApiErrorPayload {
    const payload: ApiErrorPayload = { code: this.code };
    if (this.params) payload.params = this.params;
    if (this.fields) payload.fields = this.fields;
    return payload;
  }
}

/** 錯誤代碼到 HTTP 狀態碼的對照。未列出者一律視為 400。 */
const STATUS_BY_CODE: Partial<Record<ErrorCode, number>> = {
  [ErrorCode.INTERNAL_ERROR]: 500,

  [ErrorCode.UNAUTHENTICATED]: 401,
  [ErrorCode.INVALID_CREDENTIALS]: 401,
  [ErrorCode.REFRESH_TOKEN_INVALID]: 401,
  [ErrorCode.REFRESH_TOKEN_EXPIRED]: 401,
  [ErrorCode.ACCOUNT_INACTIVE]: 401,

  [ErrorCode.FORBIDDEN]: 403,
  [ErrorCode.PASSWORD_CHANGE_REQUIRED]: 403,
  [ErrorCode.SHIFT_ASSIGN_SELF]: 403,
  [ErrorCode.MOBILITY_SELF_HANDLING]: 403,

  [ErrorCode.NOT_FOUND]: 404,

  // 衝突類：資源狀態與請求不相容
  [ErrorCode.EMAIL_ALREADY_EXISTS]: 409,
  [ErrorCode.EMPLOYEE_NO_ALREADY_EXISTS]: 409,
  [ErrorCode.HOLIDAY_DATE_DUPLICATE]: 409,
  [ErrorCode.ALREADY_CLOCKED_IN]: 409,
  [ErrorCode.LEAVE_PERIOD_OVERLAP]: 409,
  [ErrorCode.OVERTIME_PERIOD_OVERLAP]: 409,
  [ErrorCode.REQUEST_ALREADY_CLOSED]: 409,
  [ErrorCode.APPROVAL_STEP_NOT_ACTIVE]: 409,
  [ErrorCode.DEPARTMENT_HAS_MEMBERS]: 409,
  [ErrorCode.DEPARTMENT_HAS_CHILDREN]: 409,
  [ErrorCode.SCHEDULE_IN_USE]: 409,
  [ErrorCode.SCHEDULE_CODE_DUPLICATED]: 409,
  [ErrorCode.LEAVE_TYPE_IN_USE]: 409,
  [ErrorCode.USER_HAS_SUBORDINATES]: 409,
  [ErrorCode.USER_HAS_PENDING_APPROVALS]: 409,
  [ErrorCode.COMP_OFF_ALREADY_USED]: 409,
  [ErrorCode.SHIFT_TRANSITION_RULE_DUPLICATE]: 409,
  [ErrorCode.SHIFT_DATE_HAS_REQUEST]: 409,
  [ErrorCode.MOBILITY_ACTIVE_CASE_EXISTS]: 409,
  [ErrorCode.MOBILITY_CASE_CLOSED]: 409,
  [ErrorCode.MOBILITY_ARRIVAL_EXISTS]: 409,
  [ErrorCode.MOBILITY_TASK_CLOSED]: 409,
  [ErrorCode.MOBILITY_TASK_INVALID_TRANSITION]: 409,

  [ErrorCode.ATTACHMENT_TOO_LARGE]: 413,

  [ErrorCode.RATE_LIMITED]: 429,
  [ErrorCode.TOO_MANY_LOGIN_ATTEMPTS]: 429,
};

export function statusForCode(code: ErrorCode): number {
  return STATUS_BY_CODE[code] ?? 400;
}

/** 便捷建構子。 */
export const errors = {
  internal: (cause?: unknown) => new AppError(ErrorCode.INTERNAL_ERROR, { cause }),
  notFound: (params?: Record<string, ErrorParamValue>) =>
    new AppError(ErrorCode.NOT_FOUND, params ? { params } : {}),
  unauthenticated: () => new AppError(ErrorCode.UNAUTHENTICATED),
  forbidden: () => new AppError(ErrorCode.FORBIDDEN),
  validation: (fields: FieldIssue[]) => new AppError(ErrorCode.VALIDATION_FAILED, { fields }),
};
