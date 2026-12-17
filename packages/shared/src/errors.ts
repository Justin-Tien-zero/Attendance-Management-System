/**
 * 錯誤代碼契約。
 *
 * API 的錯誤回應一律形如 { error: { code, params } }：code 取自本檔的列舉，
 * params 是結構化資料。伺服端絕不回傳已翻譯的顯示句子，所有面向使用者的文字
 * 由前端以代碼查語系字典後代入 params 產生。這是雙語只需在前端解決的前提。
 */

export const ErrorCode = {
  // --- 通用 ---------------------------------------------------------------
  /** 未預期的伺服器錯誤 */
  INTERNAL_ERROR: 'internal_error',
  /** 請求格式或欄位驗證失敗，params.fields 列出各欄位問題 */
  VALIDATION_FAILED: 'validation_failed',
  /** 目標資源不存在 */
  NOT_FOUND: 'not_found',
  /** 請求過於頻繁 */
  RATE_LIMITED: 'rate_limited',

  // --- 認證與授權 ---------------------------------------------------------
  /** 未認證：未帶憑證或憑證無效，前端應導向登入頁 */
  UNAUTHENTICATED: 'unauthenticated',
  /** 已認證但權限不足，與未認證明確區分 */
  FORBIDDEN: 'forbidden',
  /** 帳號或密碼不正確。帳號不存在與密碼錯誤共用此代碼，避免帳號列舉 */
  INVALID_CREDENTIALS: 'invalid_credentials',
  /** 帳號已停用或已離職 */
  ACCOUNT_INACTIVE: 'account_inactive',
  /** 登入失敗次數過多，params.retryAfterSeconds 為可重試的秒數 */
  TOO_MANY_LOGIN_ATTEMPTS: 'too_many_login_attempts',
  /** 必須先更改密碼才能使用其他功能 */
  PASSWORD_CHANGE_REQUIRED: 'password_change_required',
  /** 續期憑證無效或已撤銷 */
  REFRESH_TOKEN_INVALID: 'refresh_token_invalid',
  /** 續期憑證已過期，需重新登入 */
  REFRESH_TOKEN_EXPIRED: 'refresh_token_expired',
  /** 密碼不符強度規則，params 指出未通過的規則 */
  PASSWORD_TOO_WEAK: 'password_too_weak',
  /** 新密碼不可與舊密碼相同 */
  PASSWORD_SAME_AS_OLD: 'password_same_as_old',
  /** 提供的目前密碼不正確 */
  CURRENT_PASSWORD_INCORRECT: 'current_password_incorrect',
  /** 重設權杖無效或已使用 */
  RESET_TOKEN_INVALID: 'reset_token_invalid',
  /** 重設權杖已過期 */
  RESET_TOKEN_EXPIRED: 'reset_token_expired',

  // --- 使用者與組織 -------------------------------------------------------
  /** 電子郵件已被使用 */
  EMAIL_ALREADY_EXISTS: 'email_already_exists',
  /** 員工編號已被使用 */
  EMPLOYEE_NO_ALREADY_EXISTS: 'employee_no_already_exists',
  /** 部門階層形成環路 */
  DEPARTMENT_CYCLE: 'department_cycle',
  /** 部門仍有在職成員，無法刪除 */
  DEPARTMENT_HAS_MEMBERS: 'department_has_members',
  /** 部門仍有子部門，無法刪除 */
  DEPARTMENT_HAS_CHILDREN: 'department_has_children',
  /** 直屬主管關係形成環路（含將自己設為自己的主管） */
  MANAGER_CYCLE: 'manager_cycle',
  /** 指定為部門主管的使用者非在職狀態 */
  DEPARTMENT_MANAGER_INACTIVE: 'department_manager_inactive',
  /** 系統必須保留至少一名在職管理者 */
  LAST_ADMIN_PROTECTED: 'last_admin_protected',
  /** 停用對象仍是他人的直屬主管，需指定接手者，params.affected 列出受影響者 */
  USER_HAS_SUBORDINATES: 'user_has_subordinates',
  /** 停用對象仍有待簽關卡，需指定接手者，params.affected 列出受影響單據 */
  USER_HAS_PENDING_APPROVALS: 'user_has_pending_approvals',
  /** 已有出勤或申請紀錄的使用者不可永久刪除，只能停用 */
  USER_NOT_DELETABLE: 'user_not_deletable',
  /** 該使用者不在必須更改密碼的狀態，無法重送一次性密碼 */
  CREDENTIALS_RESEND_NOT_APPLICABLE: 'credentials_resend_not_applicable',
  /** 狀態改為離職時必須提供離職日 */
  TERMINATION_DATE_REQUIRED: 'termination_date_required',
  /** 離職日早於到職日，params.hireDate 與 params.terminationDate 為兩個日期 */
  TERMINATION_DATE_BEFORE_HIRE_DATE: 'termination_date_before_hire_date',

  // --- 班表與行事曆 -------------------------------------------------------
  /** 預設班表不可刪除 */
  DEFAULT_SCHEDULE_PROTECTED: 'default_schedule_protected',
  /**
   * 班表仍被使用，不可刪除。params 含 assignedUserCount（以其為基本班表的人數）、
   * assignmentCount（引用它的調班筆數）與 ruleCount（引用它的換班禁止組合數）
   */
  SCHEDULE_IN_USE: 'schedule_in_use',
  /** 休息時段未完整落在班次的上下班區間內 */
  BREAK_WINDOW_OUTSIDE_SHIFT: 'break_window_outside_shift',
  /** 該日期已存在行事曆設定 */
  /** 班表代碼已被其他班表使用，params.code 為該代碼 */
  SCHEDULE_CODE_DUPLICATED: 'schedule_code_duplicated',
  HOLIDAY_DATE_DUPLICATE: 'holiday_date_duplicate',

  // --- 調班 ---------------------------------------------------------------
  /** 擁有調班權限者不可調整自己的班別 */
  SHIFT_ASSIGN_SELF: 'shift_assign_self',
  /** 該日班別已鎖定（過去的日期，或今天已上班打卡）。params 含 userId、date、lockedReason */
  SHIFT_DATE_LOCKED: 'shift_date_locked',
  /** 該日依基本班表與行事曆為非工作日，不可調班。params 含 userId、date */
  SHIFT_DATE_NOT_WORKING_DAY: 'shift_date_not_working_day',
  /** 該日已有待簽或已核准的單據。params 含 userId、date、requestType、requestId */
  SHIFT_DATE_HAS_REQUEST: 'shift_date_has_request',
  /** 調班後相鄰兩個工作日構成禁止組合。params 含 userId、date（隔日）、fromCode、toCode */
  SHIFT_TRANSITION_FORBIDDEN: 'shift_transition_forbidden',
  /** 換班禁止組合已存在 */
  SHIFT_TRANSITION_RULE_DUPLICATE: 'shift_transition_rule_duplicate',

  // --- 打卡 ---------------------------------------------------------------
  /** 當日已有上班打卡紀錄 */
  ALREADY_CLOCKED_IN: 'already_clocked_in',
  /** 尚未上班打卡，無法下班打卡 */
  NOT_CLOCKED_IN: 'not_clocked_in',
  /** 補登或修正必須填寫原因 */
  ADJUSTMENT_REASON_REQUIRED: 'adjustment_reason_required',

  // --- 補卡 ---------------------------------------------------------------
  /** 補卡日期晚於今日 */
  MISSING_PUNCH_DATE_IN_FUTURE: 'missing_punch_date_in_future',
  /** 補卡日期非該使用者的工作日 */
  MISSING_PUNCH_DATE_NOT_WORKDAY: 'missing_punch_date_not_workday',
  /** 該側已有打卡紀錄，修正既有時間屬於管理者的補登範圍 */
  PUNCH_ALREADY_EXISTS: 'punch_already_exists',
  /** 同一日同一側已有未結案的補卡申請 */
  MISSING_PUNCH_ALREADY_REQUESTED: 'missing_punch_already_requested',
  /** 逾越補卡期限，params.deadlineDays 為期限天數、params.daysAgo 為實際相差天數 */
  MISSING_PUNCH_DEADLINE_EXCEEDED: 'missing_punch_deadline_exceeded',
  /** 超過每月補卡次數上限，params.limit 為上限、params.used 為已使用次數 */
  MISSING_PUNCH_MONTHLY_LIMIT_EXCEEDED: 'missing_punch_monthly_limit_exceeded',
  /** 補登時刻不在該日班次區間內 */
  MISSING_PUNCH_TIME_OUTSIDE_SHIFT: 'missing_punch_time_outside_shift',

  // --- 假別與額度 ---------------------------------------------------------
  /** 假別代碼不可變更 */
  LEAVE_TYPE_CODE_IMMUTABLE: 'leave_type_code_immutable',
  /** 假別已被使用，只能停用不可刪除 */
  LEAVE_TYPE_IN_USE: 'leave_type_in_use',
  /** 可用額度不足，params 含 availableMinutes 與 requestedMinutes */
  INSUFFICIENT_BALANCE: 'insufficient_balance',
  /** 額度調整必須填寫原因 */
  BALANCE_REASON_REQUIRED: 'balance_reason_required',
  /** 扣減超過可用時數 */
  BALANCE_ADJUSTMENT_EXCEEDS_AVAILABLE: 'balance_adjustment_exceeds_available',
  /** 假別的最少請假時數必須是最小時數單位的倍數 */
  MINIMUM_LEAVE_NOT_MULTIPLE_OF_UNIT: 'minimum_leave_not_multiple_of_unit',
  /** 假別必須至少保留一種允許的請假單位 */
  ALLOWED_UNITS_REQUIRED: 'allowed_units_required',

  // --- 請假 ---------------------------------------------------------------
  /** 起訖時間不合法（結束不晚於開始） */
  INVALID_TIME_RANGE: 'invalid_time_range',
  /** 換算後的請假時數為零（區間全為非工作日） */
  ZERO_LEAVE_DURATION: 'zero_leave_duration',
  /** 不符該假別的最小時數單位，params.minimumUnitMinutes 為要求值 */
  BELOW_MINIMUM_UNIT: 'below_minimum_unit',
  /** 低於該假別的最少請假時數，params.minimumLeaveMinutes 為要求值 */
  BELOW_MINIMUM_LEAVE_MINUTES: 'below_minimum_leave_minutes',
  /** 該假別不支援所選的請假單位，params.allowedUnits 為允許清單 */
  LEAVE_UNIT_NOT_ALLOWED: 'leave_unit_not_allowed',
  /** 該請假單位僅適用單一日期，params.unit 為所選單位 */
  UNIT_REQUIRES_SINGLE_DATE: 'unit_requires_single_date',
  /** 未達該假別要求的提前申請天數，params.requiredDaysInAdvance 為要求值 */
  INSUFFICIENT_ADVANCE_NOTICE: 'insufficient_advance_notice',
  /** 與既有假單時段重疊，params.conflictingRequestId 指出衝突單據 */
  LEAVE_PERIOD_OVERLAP: 'leave_period_overlap',
  /** 該假別必須上傳證明文件 */
  ATTACHMENT_REQUIRED: 'attachment_required',
  /** 附件超出大小上限，params.maxBytes 為上限 */
  ATTACHMENT_TOO_LARGE: 'attachment_too_large',
  /** 附件類型不在允許清單，params.allowedTypes 為允許清單 */
  ATTACHMENT_TYPE_NOT_ALLOWED: 'attachment_type_not_allowed',
  /** 起始時間已過的已核准假單需由管理者處理 */
  CANCELLATION_REQUIRES_ADMIN: 'cancellation_requires_admin',
  /** 該狀態的單據不可取消 */
  NOT_CANCELLABLE: 'not_cancellable',

  // --- 加班 ---------------------------------------------------------------
  /** 加班時段與正常班表重疊 */
  OVERTIME_OVERLAPS_SCHEDULE: 'overtime_overlaps_schedule',
  /** 加班時段與假單重疊 */
  OVERTIME_OVERLAPS_LEAVE: 'overtime_overlaps_leave',
  /** 加班時段與既有加班單重疊 */
  OVERTIME_PERIOD_OVERLAP: 'overtime_period_overlap',
  /** 申請日期超出允許的未來範圍，params.maxFutureDays 為上限 */
  OVERTIME_DATE_OUT_OF_RANGE: 'overtime_date_out_of_range',
  /** 超過單日加班上限，params 含 limitMinutes 與 totalMinutes */
  OVERTIME_DAILY_LIMIT_EXCEEDED: 'overtime_daily_limit_exceeded',
  /** 超過單月加班上限，params 含 limitMinutes 與 totalMinutes */
  OVERTIME_MONTHLY_LIMIT_EXCEEDED: 'overtime_monthly_limit_exceeded',
  /** 核准時數不得超過申請時數 */
  APPROVED_MINUTES_EXCEED_REQUESTED: 'approved_minutes_exceed_requested',
  /** 欲扣回的補休已被請假使用，params.usedMinutes 為已使用時數 */
  COMP_OFF_ALREADY_USED: 'comp_off_already_used',

  // --- 簽核 ---------------------------------------------------------------
  /** 找不到任何合法的簽核人，無法送單 */
  NO_APPROVER_AVAILABLE: 'no_approver_available',
  /** 同一條簽核路徑中重複指定同一個部門 */
  APPROVAL_PATH_DUPLICATE_DEPARTMENT: 'approval_path_duplicate_department',
  /** 尚未輪到此關卡 */
  APPROVAL_STEP_NOT_ACTIVE: 'approval_step_not_active',
  /** 單據已結案，不得再簽核 */
  REQUEST_ALREADY_CLOSED: 'request_already_closed',
  /** 駁回必須填寫意見 */
  REJECTION_COMMENT_REQUIRED: 'rejection_comment_required',
  /** 預設簽核規則不可刪除 */
  DEFAULT_APPROVAL_RULE_PROTECTED: 'default_approval_rule_protected',

  // --- 代理人 -------------------------------------------------------------
  /** 代理人不可為申請人本人 */
  DEPUTY_CANNOT_BE_SELF: 'deputy_cannot_be_self',
  /** 代理人必須為在職使用者 */
  DEPUTY_MUST_BE_ACTIVE: 'deputy_must_be_active',
  /** 該請假時數必須指定代理人，params.thresholdMinutes 為門檻 */
  DEPUTY_REQUIRED: 'deputy_required',
  /** 代理人尚未確認，最後一關無法核准 */
  DEPUTY_NOT_CONFIRMED: 'deputy_not_confirmed',
  /** 代理人拒絕時必須填寫原因 */
  DEPUTY_REJECTION_REASON_REQUIRED: 'deputy_rejection_reason_required',
  /** 已核准的假單需由管理者更換代理人 */
  DEPUTY_CHANGE_REQUIRES_ADMIN: 'deputy_change_requires_admin',

  // --- 報表與匯出 ---------------------------------------------------------
  /** 查詢期間超過上限，params.maxDays 為允許的最大天數、params.days 為實際天數 */
  DATE_RANGE_TOO_LONG: 'date_range_too_long',
  /** 匯出筆數超過上限，params 含 maxRows 與 actualRows */
  EXPORT_TOO_MANY_ROWS: 'export_too_many_rows',

  // --- 外派 ---------------------------------------------------------------
  /** 派出國到派駐國的組合尚無手冊，無法建立案件 */
  MOBILITY_PLAYBOOK_NOT_FOUND: 'mobility_playbook_not_found',
  /** 事件發生日沒有生效中的手冊版本。params.date 為事件發生日 */
  MOBILITY_PLAYBOOK_VERSION_NOT_EFFECTIVE: 'mobility_playbook_version_not_effective',
  /** 外派者已有進行中的案件 */
  MOBILITY_ACTIVE_CASE_EXISTS: 'mobility_active_case_exists',
  /** 案件已結案，不可再變更 */
  MOBILITY_CASE_CLOSED: 'mobility_case_closed',
  /** 成員已有抵達事件。params.memberName 為該成員姓名 */
  MOBILITY_ARRIVAL_EXISTS: 'mobility_arrival_exists',
  /** 住址變更涵蓋的成員尚未抵達，或發生日早於其抵達日。params.memberName 為該成員姓名 */
  MOBILITY_EVENT_BEFORE_ARRIVAL: 'mobility_event_before_arrival',
  /** 不得以承辦身分處理自己為外派者的案件，管理者亦同 */
  MOBILITY_SELF_HANDLING: 'mobility_self_handling',
  /** 待辦已被取代，不可再變更狀態 */
  MOBILITY_TASK_CLOSED: 'mobility_task_closed',
  /** 待辦目前的狀態不能執行此操作 */
  MOBILITY_TASK_INVALID_TRANSITION: 'mobility_task_invalid_transition',
  /** 仍有前置待辦未完成或未標記不適用 */
  MOBILITY_TASK_PREREQUISITE_PENDING: 'mobility_task_prerequisite_pending',
  /** 此步驟需要證明文件才能完成 */
  MOBILITY_TASK_EVIDENCE_REQUIRED: 'mobility_task_evidence_required',
  /** 指定的使用者非在職：不能成為承辦人，也不能為其建立外派案件 */
  MOBILITY_USER_INACTIVE: 'mobility_user_inactive',

  // --- 手冊問答 -----------------------------------------------------------
  /** 尚未匯入任何手冊語料，無法作答。不得以空語料勉強回應 */
  HANDBOOK_CORPUS_NOT_READY: 'handbook_corpus_not_ready',
  /** 問句超過長度上限，params.maxLength 為允許的最大字數、params.length 為實際字數 */
  HANDBOOK_QUESTION_TOO_LONG: 'handbook_question_too_long',
  /** 外部的嵌入或生成服務失敗或逾時。此失敗不影響系統其他功能 */
  HANDBOOK_SERVICE_UNAVAILABLE: 'handbook_service_unavailable',
} as const;

export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

/** 錯誤參數。值限定為可安全序列化且可代入語系字典的型別。 */
export type ErrorParamValue = string | number | boolean | null | string[] | number[];

export interface FieldIssue {
  /** 欄位路徑，例如 startAt 或 items.0.leaveTypeId */
  field: string;
  /** 該欄位未通過的規則代碼 */
  code: string;
  /** 規則相關的參數，例如 { minimum: 8 } */
  params?: Record<string, ErrorParamValue>;
}

export interface ApiErrorPayload {
  code: ErrorCode;
  params?: Record<string, ErrorParamValue>;
  /** 僅 VALIDATION_FAILED 使用：逐欄位的問題清單 */
  fields?: FieldIssue[];
}

/** API 錯誤回應的外層結構。 */
export interface ApiErrorResponse {
  error: ApiErrorPayload;
}

/** 所有錯誤代碼的陣列，供測試與前端字典完整性檢查使用。 */
export const ALL_ERROR_CODES: readonly ErrorCode[] = Object.values(ErrorCode);

/** 判斷任意值是否為已定義的錯誤代碼。 */
export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === 'string' && (ALL_ERROR_CODES as readonly string[]).includes(value);
}

/** 判斷任意回應是否為 API 錯誤回應。 */
export function isApiErrorResponse(value: unknown): value is ApiErrorResponse {
  if (typeof value !== 'object' || value === null) return false;
  const error = (value as { error?: unknown }).error;
  if (typeof error !== 'object' || error === null) return false;
  return isErrorCode((error as { code?: unknown }).code);
}
