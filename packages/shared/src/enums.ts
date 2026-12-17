/**
 * 全系統共用的列舉代碼。
 *
 * 這些代碼同時是資料庫儲存值與 API 交換值。資料庫只存代碼，不存任何顯示名稱；
 * 對應的中英文文字一律由前端語系字典依代碼查表產生。
 */

/** 使用者角色。「主管」不是角色，而是由 manager 關係推導出的身分。 */
export const Role = {
  ADMIN: 'admin',
  EMPLOYEE: 'employee',
} as const;
export type Role = (typeof Role)[keyof typeof Role];

/** 使用者狀態。只有在職者可登入。 */
export const UserStatus = {
  ACTIVE: 'active',
  SUSPENDED: 'suspended',
  RESIGNED: 'resigned',
} as const;
export type UserStatus = (typeof UserStatus)[keyof typeof UserStatus];

/**
 * 使用者性別。
 *
 * 以代碼儲存，顯示文字由前端語系字典產生。UNDISCLOSED 是明確的一項而非空值：
 * 空值同時意味「沒填」與「不願揭露」，統計時無從區分。
 */
export const Gender = {
  MALE: 'male',
  FEMALE: 'female',
  OTHER: 'other',
  UNDISCLOSED: 'undisclosed',
} as const;
export type Gender = (typeof Gender)[keyof typeof Gender];

export const ALL_GENDERS: readonly Gender[] = Object.values(Gender);

/** 介面與郵件語系。 */
export const Locale = {
  ZH_TW: 'zh-TW',
  EN: 'en',
  // 日文沒有需要區分的地區變體，與 en 一樣只用語言碼
  JA: 'ja',
} as const;
export type Locale = (typeof Locale)[keyof typeof Locale];

export const SUPPORTED_LOCALES: readonly Locale[] = [Locale.ZH_TW, Locale.EN, Locale.JA];
export const FALLBACK_LOCALE: Locale = Locale.ZH_TW;

/**
 * 由語言標籤（瀏覽器的 navigator.language 或 Accept-Language）推導語系。
 *
 * 以語言前綴比對：zh-* 一律對應繁體中文、ja-* 對應日文，其餘不支援的語言對應英文。
 * 前端偵測與後端推斷共用這一份，兩邊對「不認得的語言」的處理才不會分歧。
 * 沒有任何語言資訊時退回系統預設語系。
 */
export function localeFromLanguageTag(language: string | null | undefined): Locale {
  const lower = language?.trim().toLowerCase();
  if (!lower) return FALLBACK_LOCALE;
  if (lower.startsWith('zh')) return Locale.ZH_TW;
  if (lower.startsWith('ja')) return Locale.JA;
  return Locale.EN;
}

/** 出勤判定結果。 */
export const AttendanceStatus = {
  /** 正常出勤 */
  NORMAL: 'normal',
  /** 遲到 */
  LATE: 'late',
  /** 早退 */
  EARLY_LEAVE: 'early_leave',
  /** 遲到且早退 */
  LATE_AND_EARLY_LEAVE: 'late_and_early_leave',
  /** 缺卡：僅有上班或僅有下班打卡，且該工作日已結束 */
  MISSING_PUNCH: 'missing_punch',
  /** 非工作日的打卡，不列入遲到早退判定 */
  NON_WORKING_DAY: 'non_working_day',
} as const;
export type AttendanceStatus = (typeof AttendanceStatus)[keyof typeof AttendanceStatus];

/**
 * 缺勤（該工作日完全無打卡且無核准假單）不是 attendance_records 上的狀態：
 * 沒有打卡就沒有資料列。報表在查詢時以工作日集合推導，代碼在此定義供前端顯示。
 */
export const DERIVED_ABSENT_STATUS = 'absent';

/** 行事曆項目類型。覆寫班表的工作日設定。 */
export const HolidayType = {
  /** 假日：即使落在班表工作日也視為非工作日 */
  HOLIDAY: 'holiday',
  /** 補班日：即使落在班表非工作日也視為工作日 */
  MAKEUP_WORKDAY: 'makeup_workday',
} as const;
export type HolidayType = (typeof HolidayType)[keyof typeof HolidayType];

/**
 * 單據類型。簽核關卡以此區分所指向的單據。
 *
 * 新增型別時，簽核流程中所有依此分派的位置都必須一併補上分支；
 * 那些位置以窮盡式 switch 撰寫，漏改會在型別檢查階段失敗。
 */
export const RequestType = {
  LEAVE: 'leave',
  OVERTIME: 'overtime',
  MISSING_PUNCH: 'missing_punch',
} as const;
export type RequestType = (typeof RequestType)[keyof typeof RequestType];

export const ALL_REQUEST_TYPES: readonly RequestType[] = Object.values(RequestType);

/** 補卡的側別：要補的是上班卡還是下班卡。 */
export const MissingPunchSide = {
  CLOCK_IN: 'clock_in',
  CLOCK_OUT: 'clock_out',
} as const;
export type MissingPunchSide = (typeof MissingPunchSide)[keyof typeof MissingPunchSide];

export const ALL_MISSING_PUNCH_SIDES: readonly MissingPunchSide[] = Object.values(MissingPunchSide);

/**
 * 補卡時刻的來源。
 *
 * MANUAL：使用者自行輸入時刻。
 * SCHEDULE：一律套用該日班表的上下班時刻，使用者送出的時刻會被忽略。
 */
export const MissingPunchTimeSource = {
  MANUAL: 'manual',
  SCHEDULE: 'schedule',
} as const;
export type MissingPunchTimeSource =
  (typeof MissingPunchTimeSource)[keyof typeof MissingPunchTimeSource];

/** 單據狀態。 */
export const RequestStatus = {
  /** 待簽核 */
  PENDING: 'pending',
  /** 已核准（全部關卡通過） */
  APPROVED: 'approved',
  /** 已駁回（任一關卡駁回） */
  REJECTED: 'rejected',
  /** 已取消（申請人主動取消） */
  CANCELLED: 'cancelled',
  /** 已撤銷（管理者撤回已核准的單據） */
  REVOKED: 'revoked',
} as const;
export type RequestStatus = (typeof RequestStatus)[keyof typeof RequestStatus];

/** 已結案、不得再簽核的單據狀態。 */
export const CLOSED_REQUEST_STATUSES: readonly RequestStatus[] = [
  RequestStatus.APPROVED,
  RequestStatus.REJECTED,
  RequestStatus.CANCELLED,
  RequestStatus.REVOKED,
];

/** 簽核關卡狀態。 */
export const ApprovalStepStatus = {
  /** 尚未輪到：前一關尚未核准 */
  WAITING: 'waiting',
  /** 待簽核：目前輪到此關 */
  PENDING: 'pending',
  /** 已核准 */
  APPROVED: 'approved',
  /** 已駁回 */
  REJECTED: 'rejected',
  /** 已失效：單據被駁回、取消或撤銷後，尚未進行的關卡一併失效 */
  INVALIDATED: 'invalidated',
} as const;
export type ApprovalStepStatus = (typeof ApprovalStepStatus)[keyof typeof ApprovalStepStatus];

/** 系統內建假別代碼。管理者可另行新增自訂假別。 */
export const LeaveTypeCode = {
  /** 特休 */
  ANNUAL: 'annual',
  /** 補休 */
  COMP_OFF: 'comp_off',
  /** 事假 */
  PERSONAL: 'personal',
  /** 病假 */
  SICK: 'sick',
  /** 婚假 */
  MARRIAGE: 'marriage',
  /** 喪假 */
  BEREAVEMENT: 'bereavement',
  /** 產假 */
  MATERNITY: 'maternity',
  /** 陪產假 */
  PATERNITY: 'paternity',
  /** 公假 */
  OFFICIAL: 'official',
} as const;
export type LeaveTypeCode = (typeof LeaveTypeCode)[keyof typeof LeaveTypeCode];

export const SYSTEM_LEAVE_TYPE_CODES: readonly string[] = Object.values(LeaveTypeCode);

/**
 * 請假單位。決定使用者需要輸入什麼，以及系統如何依班表推導實際起訖時間。
 *
 * 整天與半天不需要輸入時刻；半天以班表的休息時段切分，休息時段不在班次正中央時
 * 上下半天的時數不相等，實際請多少就扣多少。
 */
export const LeaveUnit = {
  /** 整天：班次上班時刻至下班時刻，可跨多日 */
  FULL_DAY: 'full_day',
  /** 上半天：上班時刻至休息開始 */
  HALF_DAY_AM: 'half_day_am',
  /** 下半天：休息結束至下班時刻 */
  HALF_DAY_PM: 'half_day_pm',
  /** 小時假：使用者指定同一日內的起訖時刻 */
  HOURLY: 'hourly',
} as const;
export type LeaveUnit = (typeof LeaveUnit)[keyof typeof LeaveUnit];

export const ALL_LEAVE_UNITS: readonly LeaveUnit[] = Object.values(LeaveUnit);

/** 僅適用單一日期的請假單位。整天可跨多日，其餘不可。 */
export const SINGLE_DATE_LEAVE_UNITS: readonly LeaveUnit[] = [
  LeaveUnit.HALF_DAY_AM,
  LeaveUnit.HALF_DAY_PM,
  LeaveUnit.HOURLY,
];

/** 起訖時間由班表推導、不接受使用者輸入時刻的請假單位。 */
export function isScheduleDerivedUnit(unit: LeaveUnit): boolean {
  return unit !== LeaveUnit.HOURLY;
}

/** 加班的補償方式，於申請時由員工選擇。 */
export const CompensationType = {
  /** 轉補休：核准後建立補休額度並設到期日 */
  COMP_OFF: 'comp_off',
  /** 領加班費：僅記錄時數供薪資作業 */
  PAYMENT: 'payment',
} as const;
export type CompensationType = (typeof CompensationType)[keyof typeof CompensationType];

/** 額度的來源。 */
export const BalanceSource = {
  /** 法定核給：依年資級距自動產生 */
  STATUTORY: 'statutory',
  /** 加班轉入：由核准的加班單轉換 */
  OVERTIME_CONVERSION: 'overtime_conversion',
  /** 人工調整：管理者手動加給 */
  MANUAL: 'manual',
} as const;
export type BalanceSource = (typeof BalanceSource)[keyof typeof BalanceSource];

/** 額度異動分類帳的異動類型。 */
export const BalanceTransactionType = {
  /** 核給 */
  GRANT: 'grant',
  /** 加班轉入 */
  OVERTIME_CONVERSION: 'overtime_conversion',
  /** 請假扣抵 */
  DEDUCTION: 'deduction',
  /** 假單取消或撤銷的回補 */
  REFUND: 'refund',
  /** 管理者手動調整 */
  ADJUSTMENT: 'adjustment',
  /** 到期遞延 */
  DEFERRAL: 'deferral',
  /** 到期失效 */
  FORFEITURE: 'forfeiture',
} as const;
export type BalanceTransactionType =
  (typeof BalanceTransactionType)[keyof typeof BalanceTransactionType];

/** 代理人對代理指定的回應狀態。 */
export const DeputyStatus = {
  /** 待確認：已指定但代理人尚未回應 */
  PENDING: 'pending',
  /** 已接受 */
  ACCEPTED: 'accepted',
  /** 已拒絕 */
  REJECTED: 'rejected',
} as const;
export type DeputyStatus = (typeof DeputyStatus)[keyof typeof DeputyStatus];

/** 特休到期時的處理模式，由管理者於系統設定選擇。 */
export const AnnualLeaveExpiryMode = {
  /** 遞延一年（僅限未曾遞延過的額度） */
  DEFER: 'defer',
  /** 失效並記錄應折發工資的時數 */
  FORFEIT: 'forfeit',
} as const;
export type AnnualLeaveExpiryMode =
  (typeof AnnualLeaveExpiryMode)[keyof typeof AnnualLeaveExpiryMode];

/** 郵件模板代碼。每個模板皆需具備中英文兩種版本。 */
export const EmailTemplate = {
  /** 新帳號一次性密碼通知 */
  ACCOUNT_CREDENTIALS: 'account_credentials',
  /** 密碼重設連結 */
  PASSWORD_RESET: 'password_reset',
  /** 簽核待辦通知 */
  APPROVAL_PENDING: 'approval_pending',
  /** 單據核准通知 */
  APPROVAL_APPROVED: 'approval_approved',
  /** 單據駁回通知 */
  APPROVAL_REJECTED: 'approval_rejected',
  /** 代理人邀請 */
  DEPUTY_INVITATION: 'deputy_invitation',
  /** 代理人回應結果通知 */
  DEPUTY_RESPONSE: 'deputy_response',
  /** 外派待辦到期前提醒（寄給外派者本人） */
  MOBILITY_TASK_REMINDER: 'mobility_task_reminder',
  /** 外派待辦逾期通知（寄給承辦人與外派者本人） */
  MOBILITY_TASK_OVERDUE: 'mobility_task_overdue',
} as const;
export type EmailTemplate = (typeof EmailTemplate)[keyof typeof EmailTemplate];
export const ALL_EMAIL_TEMPLATES: readonly EmailTemplate[] = Object.values(EmailTemplate);

/** 郵件寄送狀態。 */
export const EmailStatus = {
  SENT: 'sent',
  FAILED: 'failed',
} as const;
export type EmailStatus = (typeof EmailStatus)[keyof typeof EmailStatus];

/** 稽核紀錄的操作類型。 */
export const AuditAction = {
  USER_CREATED: 'user_created',
  USER_UPDATED: 'user_updated',
  USER_SUSPENDED: 'user_suspended',
  CREDENTIALS_RESENT: 'credentials_resent',
  ATTENDANCE_ADJUSTED: 'attendance_adjusted',
  BALANCE_ADJUSTED: 'balance_adjusted',
  LEAVE_CANCELLED_BY_ADMIN: 'leave_cancelled_by_admin',
  LEAVE_CREATED_BY_ADMIN: 'leave_created_by_admin',
  OVERTIME_REVOKED: 'overtime_revoked',
  APPROVER_REASSIGNED: 'approver_reassigned',
  DEPUTY_CHANGED_BY_ADMIN: 'deputy_changed_by_admin',
  SETTINGS_UPDATED: 'settings_updated',
  SHIFT_ASSIGNED: 'shift_assigned',
  MOBILITY_COORDINATOR_GRANTED: 'mobility_coordinator_granted',
  MOBILITY_COORDINATOR_REVOKED: 'mobility_coordinator_revoked',
} as const;
export type AuditAction = (typeof AuditAction)[keyof typeof AuditAction];

/**
 * 排班表中某格不可調整的原因。
 *
 *   - past：過去的日期
 *   - clocked_in：今天已上班打卡
 *   - has_request：該日已有待簽或已核准的請假、加班或補卡單
 *   - non_working_day：依基本班表與行事曆為非工作日
 */
export const ShiftLockReason = {
  PAST: 'past',
  CLOCKED_IN: 'clocked_in',
  HAS_REQUEST: 'has_request',
  NON_WORKING_DAY: 'non_working_day',
} as const;
export type ShiftLockReason = (typeof ShiftLockReason)[keyof typeof ShiftLockReason];

/** 一週的工作日以 0（週日）至 6（週六）表示，與 JavaScript 的 getDay() 一致。 */
export const Weekday = {
  SUNDAY: 0,
  MONDAY: 1,
  TUESDAY: 2,
  WEDNESDAY: 3,
  THURSDAY: 4,
  FRIDAY: 5,
  SATURDAY: 6,
} as const;
export type Weekday = (typeof Weekday)[keyof typeof Weekday];

// ---------------------------------------------------------------------------
// 外派（Global Mobility）
// ---------------------------------------------------------------------------

/**
 * 派駐地時區表，以 ISO 3166-1 二位字母代碼為鍵。
 *
 * 本表同時是「系統支援的國家」清單：手冊匯入、建立案件與承辦權限都只接受這裡的國家。
 * 目前只涵蓋單一時區的國家，派駐國即可唯一決定時區；擴及多時區國家時須改為案件層級的時區。
 */
export const MOBILITY_COUNTRY_TIMEZONES = {
  TW: 'Asia/Taipei',
  JP: 'Asia/Tokyo',
  IN: 'Asia/Kolkata',
} as const;
export type MobilityCountry = keyof typeof MOBILITY_COUNTRY_TIMEZONES;
export const MOBILITY_COUNTRIES = Object.keys(MOBILITY_COUNTRY_TIMEZONES) as MobilityCountry[];

export function isMobilityCountry(value: unknown): value is MobilityCountry {
  return typeof value === 'string' && Object.hasOwn(MOBILITY_COUNTRY_TIMEZONES, value);
}

/** 觸發手冊步驟的錨點事件。 */
export const MobilityAnchorEvent = {
  ARRIVAL: 'arrival',
  ADDRESS_CHANGE: 'address_change',
} as const;
export type MobilityAnchorEvent = (typeof MobilityAnchorEvent)[keyof typeof MobilityAnchorEvent];
export const ALL_MOBILITY_ANCHOR_EVENTS = Object.values(MobilityAnchorEvent);

/** 步驟相對錨點事件的偏移單位。期限一律以日曆天或小時計算。 */
export const MobilityOffsetUnit = {
  DAY: 'day',
  HOUR: 'hour',
} as const;
export type MobilityOffsetUnit = (typeof MobilityOffsetUnit)[keyof typeof MobilityOffsetUnit];
export const ALL_MOBILITY_OFFSET_UNITS = Object.values(MobilityOffsetUnit);

/** 案件成員與外派者的關係。也是步驟的「適用對象」。 */
export const MobilityRelation = {
  SELF: 'self',
  SPOUSE: 'spouse',
  CHILD: 'child',
} as const;
export type MobilityRelation = (typeof MobilityRelation)[keyof typeof MobilityRelation];
export const ALL_MOBILITY_RELATIONS = Object.values(MobilityRelation);

/** 步驟的辦理單位：以個人辦理者每位適用成員一筆待辦，以戶辦理者每個事件一筆。 */
export const MobilityStepScope = {
  PERSON: 'person',
  HOUSEHOLD: 'household',
} as const;
export type MobilityStepScope = (typeof MobilityStepScope)[keyof typeof MobilityStepScope];
export const ALL_MOBILITY_STEP_SCOPES = Object.values(MobilityStepScope);

/** 期限性質。法定期限必須載明法源。 */
export const MobilityDeadlineKind = {
  STATUTORY: 'statutory',
  INTERNAL: 'internal',
} as const;
export type MobilityDeadlineKind = (typeof MobilityDeadlineKind)[keyof typeof MobilityDeadlineKind];
export const ALL_MOBILITY_DEADLINE_KINDS = Object.values(MobilityDeadlineKind);

/** 步驟的負責方。外派者本人只能處理負責方為本人的待辦。 */
export const MobilityStepOwner = {
  ASSIGNEE: 'assignee',
  COORDINATOR: 'coordinator',
  EXTERNAL: 'external',
} as const;
export type MobilityStepOwner = (typeof MobilityStepOwner)[keyof typeof MobilityStepOwner];
export const ALL_MOBILITY_STEP_OWNERS = Object.values(MobilityStepOwner);

/**
 * 待辦的存入狀態。
 *
 * 「等待中」（有前置待辦未完成）與「逾期」不在此列：兩者由系統在讀取時推導，
 * 存下來就會在前置待辦變動或時間經過時漂移。
 */
export const MobilityTaskStatus = {
  TODO: 'todo',
  IN_PROGRESS: 'in_progress',
  BLOCKED: 'blocked',
  DONE: 'done',
  NOT_APPLICABLE: 'not_applicable',
  /** 被之後的住址變更取代。只由系統寫入，之後不可再變更 */
  SUPERSEDED: 'superseded',
} as const;
export type MobilityTaskStatus = (typeof MobilityTaskStatus)[keyof typeof MobilityTaskStatus];
export const ALL_MOBILITY_TASK_STATUSES = Object.values(MobilityTaskStatus);

/** 未結束的狀態：會被判定逾期、會觸發通知、會被住址變更取代。 */
export const MOBILITY_OPEN_TASK_STATUSES: readonly MobilityTaskStatus[] = [
  MobilityTaskStatus.TODO,
  MobilityTaskStatus.IN_PROGRESS,
  MobilityTaskStatus.BLOCKED,
];

/** 已滿足的狀態：作為前置待辦時不再擋住後續待辦。 */
export const MOBILITY_SATISFIED_TASK_STATUSES: readonly MobilityTaskStatus[] = [
  MobilityTaskStatus.DONE,
  MobilityTaskStatus.NOT_APPLICABLE,
];

/** 對待辦的操作。 */
export const MobilityTaskAction = {
  START: 'start',
  COMPLETE: 'complete',
  BLOCK: 'block',
  UNBLOCK: 'unblock',
  NOT_APPLICABLE: 'not_applicable',
  REOPEN: 'reopen',
} as const;
export type MobilityTaskAction = (typeof MobilityTaskAction)[keyof typeof MobilityTaskAction];
export const ALL_MOBILITY_TASK_ACTIONS = Object.values(MobilityTaskAction);

/** 外派案件的狀態。 */
export const MobilityCaseStatus = {
  ACTIVE: 'active',
  CLOSED: 'closed',
} as const;
export type MobilityCaseStatus = (typeof MobilityCaseStatus)[keyof typeof MobilityCaseStatus];
export const ALL_MOBILITY_CASE_STATUSES = Object.values(MobilityCaseStatus);

/** 到期前提醒的提前天數。 */
export const MOBILITY_REMINDER_LEAD_DAYS = 3;

/** 「即將到期」的天數範圍：未逾期且於此天數內到期。 */
export const MOBILITY_DUE_SOON_DAYS = 7;
