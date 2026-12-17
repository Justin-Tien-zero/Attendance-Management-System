import { z } from 'zod';
import {
  ALL_MOBILITY_ANCHOR_EVENTS,
  ALL_MOBILITY_CASE_STATUSES,
  ALL_MOBILITY_TASK_ACTIONS,
  MOBILITY_COUNTRIES,
  MobilityRelation,
  MobilityTaskAction,
  type Locale,
  type MobilityAnchorEvent,
  type MobilityCaseStatus,
  type MobilityCountry,
  type MobilityDeadlineKind,
  type MobilityOffsetUnit,
  type MobilityRelation as MobilityRelationType,
  type MobilityStepOwner,
  type MobilityStepScope,
  type MobilityTaskAction as MobilityTaskActionType,
  type MobilityTaskStatus,
} from '../enums';
import {
  booleanQuerySchema,
  idSchema,
  isoDateSchema,
  timeOfDaySchema,
  trimmedString,
} from './common';

/**
 * 外派（Global Mobility）。
 *
 * 錨點事件的發生日與時刻是**派駐地的牆上時間**，不是台灣的業務日期；
 * 到期時間點由伺服端依派駐地時區計算後以 ISO 8601 回傳。
 */

/** 國家代碼，限於派駐地時區表中的國家。 */
export const mobilityCountrySchema = z.enum(
  MOBILITY_COUNTRIES as [MobilityCountry, ...MobilityCountry[]],
);

/** 系統目前唯一的派出國。案件建立時未指定即為台灣。 */
export const DEFAULT_MOBILITY_ORIGIN: MobilityCountry = 'TW';

// --- 案件 -----------------------------------------------------------------

export const createMobilityCaseSchema = z
  .object({
    assigneeId: idSchema,
    originCountry: mobilityCountrySchema.default(DEFAULT_MOBILITY_ORIGIN),
    hostCountry: mobilityCountrySchema,
    cohort: trimmedString(100).nullish(),
  })
  .refine((v) => v.originCountry !== v.hostCountry, {
    message: '派駐國不可與派出國相同',
    path: ['hostCountry'],
  });
export type CreateMobilityCaseInput = z.infer<typeof createMobilityCaseSchema>;

/** 結案、重新開啟或修改梯次。派駐國建立後不可變更，因此不在此列。 */
export const updateMobilityCaseSchema = z
  .object({
    status: z.enum(ALL_MOBILITY_CASE_STATUSES as [MobilityCaseStatus, ...MobilityCaseStatus[]]),
    cohort: trimmedString(100).nullable(),
  })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, '至少需修改一個欄位');
export type UpdateMobilityCaseInput = z.infer<typeof updateMobilityCaseSchema>;

/**
 * 新增眷屬成員。
 *
 * 以 strict 拒絕未知欄位：成員資料刻意只有關係與姓名，任何證件號碼都不該被送進來，
 * 更不該被靜默丟棄而讓呼叫端以為已經存下。
 */
export const addMobilityMemberSchema = z
  .object({
    relation: z.enum([MobilityRelation.SPOUSE, MobilityRelation.CHILD]),
    name: trimmedString(100),
  })
  .strict();
export type AddMobilityMemberInput = z.infer<typeof addMobilityMemberSchema>;

// --- 事件 -----------------------------------------------------------------

export const createMobilityEventSchema = z.object({
  type: z.enum(ALL_MOBILITY_ANCHOR_EVENTS as [MobilityAnchorEvent, ...MobilityAnchorEvent[]]),
  /** 派駐地的日期 */
  occurredOn: isoDateSchema,
  /** 派駐地的時刻（HH:mm）；未知時為 null，以小時計的期限從當地零時起算 */
  occurredTime: timeOfDaySchema.nullable().default(null),
  memberIds: z
    .array(idSchema)
    .min(1, '至少需涵蓋一位成員')
    .max(50)
    .refine((v) => new Set(v).size === v.length, '成員不可重複'),
});
export type CreateMobilityEventInput = z.infer<typeof createMobilityEventSchema>;

/** 修正事件的發生日與時刻。採用的手冊版本不會因此改變。 */
export const updateMobilityEventSchema = z.object({
  occurredOn: isoDateSchema,
  occurredTime: timeOfDaySchema.nullable().default(null),
});
export type UpdateMobilityEventInput = z.infer<typeof updateMobilityEventSchema>;

// --- 待辦 -----------------------------------------------------------------

export const mobilityTaskActionSchema = z
  .object({
    action: z.enum(
      ALL_MOBILITY_TASK_ACTIONS as [MobilityTaskActionType, ...MobilityTaskActionType[]],
    ),
    reason: z
      .string()
      .trim()
      .max(500)
      .optional()
      .transform((v) => (v ? v : undefined)),
  })
  .refine((v) => v.action !== MobilityTaskAction.BLOCK || v.reason !== undefined, {
    message: '標記卡關必須填寫原因',
    path: ['reason'],
  });
export type MobilityTaskActionInput = z.infer<typeof mobilityTaskActionSchema>;

// --- 總覽 -----------------------------------------------------------------

export const mobilityCaseListQuerySchema = z.object({
  hostCountry: mobilityCountrySchema.optional(),
  status: z
    .enum(ALL_MOBILITY_CASE_STATUSES as [MobilityCaseStatus, ...MobilityCaseStatus[]])
    .optional(),
  overdue: booleanQuerySchema.optional(),
  blocked: booleanQuerySchema.optional(),
  dueSoon: booleanQuerySchema.optional(),
});
export type MobilityCaseListQuery = z.infer<typeof mobilityCaseListQuerySchema>;

// --- 承辦權限 -------------------------------------------------------------

export const mobilityCoordinatorParamsSchema = z.object({
  userId: idSchema,
  country: mobilityCountrySchema,
});
export type MobilityCoordinatorParams = z.infer<typeof mobilityCoordinatorParamsSchema>;

// --- 回應 DTO -------------------------------------------------------------

/** 手冊步驟的一種語系文字。手冊文字是內容，不經前端字典翻譯。 */
export interface MobilityStepText {
  title: string;
  description: string | null;
}

export interface MobilityStep {
  id: string;
  code: string;
  anchorEvent: MobilityAnchorEvent;
  offsetValue: number;
  offsetUnit: MobilityOffsetUnit;
  appliesTo: MobilityRelationType[];
  scope: MobilityStepScope;
  deadlineKind: MobilityDeadlineKind;
  owner: MobilityStepOwner;
  requiresEvidence: boolean;
  legalBasis: string | null;
  texts: Record<Locale, MobilityStepText>;
  /** 前置步驟的代碼 */
  dependsOn: string[];
}

export interface MobilityPlaybookVersionSummary {
  id: string;
  effectiveFrom: string;
  /** 是否已被任何錨點事件採用；已採用的版本不可再被取代 */
  inUse: boolean;
  stepCount: number;
  importedAt: string;
}

export interface MobilityPlaybookSummary {
  id: string;
  originCountry: MobilityCountry;
  hostCountry: MobilityCountry;
  versions: MobilityPlaybookVersionSummary[];
}

export interface MobilityPlaybookVersionDetail extends MobilityPlaybookVersionSummary {
  playbookId: string;
  originCountry: MobilityCountry;
  hostCountry: MobilityCountry;
  steps: MobilityStep[];
}

export interface MobilityTaskCounts {
  /** 未結束的待辦 */
  open: number;
  overdue: number;
  blocked: number;
  dueSoon: number;
}

export interface MobilityCaseSummary {
  id: string;
  assignee: { id: string; name: string; employeeNo: string };
  originCountry: MobilityCountry;
  hostCountry: MobilityCountry;
  status: MobilityCaseStatus;
  cohort: string | null;
  counts: MobilityTaskCounts;
  /** 最早的未結束待辦到期時間點；沒有未結束待辦時為 null */
  nextDueAt: string | null;
  createdAt: string;
}

export interface MobilityMember {
  id: string;
  relation: MobilityRelationType;
  name: string;
  /** 只有本人對應系統帳號；眷屬恆為 null */
  userId: string | null;
}

export interface MobilityEvent {
  id: string;
  type: MobilityAnchorEvent;
  occurredOn: string;
  occurredTime: string | null;
  memberIds: string[];
  playbookVersionId: string;
  effectiveFrom: string;
  recordedBy: { id: string; name: string } | null;
  createdAt: string;
}

export interface MobilityEvidence {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedBy: { id: string; name: string } | null;
  createdAt: string;
}

export interface MobilityTaskActivity {
  id: string;
  actor: { id: string; name: string } | null;
  fromStatus: MobilityTaskStatus | null;
  toStatus: MobilityTaskStatus;
  reason: string | null;
  createdAt: string;
}

/** 待辦所屬步驟中，呈現待辦時需要的欄位。 */
export type MobilityTaskStep = Pick<
  MobilityStep,
  | 'code'
  | 'offsetUnit'
  | 'scope'
  | 'deadlineKind'
  | 'owner'
  | 'requiresEvidence'
  | 'legalBasis'
  | 'texts'
>;

export interface MobilityTask {
  id: string;
  eventId: string;
  /** 以戶辦理的待辦沒有所屬成員 */
  memberId: string | null;
  step: MobilityTaskStep;
  status: MobilityTaskStatus;
  /** 推導：未結束且有前置待辦尚未完成或不適用 */
  isWaiting: boolean;
  /** 推導：未結束且目前時間已超過到期時間點 */
  isOverdue: boolean;
  dueAt: string;
  blockedReason: string | null;
  completedAt: string | null;
  completedBy: { id: string; name: string } | null;
  prerequisiteTaskIds: string[];
  evidence: MobilityEvidence[];
  activities: MobilityTaskActivity[];
}

export interface MobilityCaseDetail extends MobilityCaseSummary {
  hostTimezone: string;
  members: MobilityMember[];
  events: MobilityEvent[];
  tasks: MobilityTask[];
  /** 檢視者能否以承辦身分處理此案件 */
  canCoordinate: boolean;
  /** 檢視者是否為此案件的外派者本人 */
  viewerIsAssignee: boolean;
}

export interface MobilityCoordinatorGrant {
  userId: string;
  name: string;
  email: string;
  country: MobilityCountry;
  grantedBy: { id: string; name: string } | null;
  createdAt: string;
}

/** 建立案件時可選的外派者：只含挑人所需的欄位，不外洩其他人事資料。 */
export interface MobilityAssignableUser {
  id: string;
  name: string;
  employeeNo: string;
  departmentName: string | null;
}
