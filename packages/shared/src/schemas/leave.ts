import { z } from 'zod';
import {
  ALL_LEAVE_UNITS,
  type BalanceSource,
  type BalanceTransactionType,
  type DeputyStatus,
  LeaveUnit,
  RequestStatus,
} from '../enums';
import {
  idSchema,
  isoDateSchema,
  paginationQuerySchema,
  timeOfDaySchema,
  timeToMinutes,
  reasonSchema,
  trimmedString,
} from './common';

/**
 * 假別的最小時數單位可選值。
 *
 * 前端的時間選單以此為間隔，而 Ant Design 的 minuteStep 必須能整除 60，
 * 因此 60 分鐘以內只開放 60 的因數；超過一小時者以整小時為單位。
 */
export const MINIMUM_UNIT_MINUTES_CHOICES: readonly number[] = [
  5, 6, 10, 12, 15, 20, 30, 60, 120, 240, 480,
];

/** 假別。代碼建立後不可變更。 */
const leaveTypeBase = z.object({
  code: z
    .string()
    .trim()
    .regex(/^[a-z][a-z0-9_]{1,49}$/, '代碼須為小寫英數與底線，且以字母開頭'),
  deductsBalance: z.boolean().default(true),
  requiresAttachment: z.boolean().default(false),
  /** 申請時數必須是此值的倍數 */
  minimumUnitMinutes: z.coerce
    .number()
    .int()
    .refine((v) => MINIMUM_UNIT_MINUTES_CHOICES.includes(v), '最小時數單位必須為允許的值之一')
    .default(60),
  /** 單次申請不得低於的時數下限 */
  minimumLeaveMinutes: z.coerce.number().int().min(1).max(1440).default(60),
  /** 該假別允許的請假單位，不可為空 */
  allowedUnits: z
    .array(z.nativeEnum(LeaveUnit))
    .min(1, '至少需保留一種請假單位')
    .refine((v) => new Set(v).size === v.length, '請假單位不可重複')
    .default([...ALL_LEAVE_UNITS]),
  requiredDaysInAdvance: z.coerce.number().int().min(0).max(365).default(0),
  /** 自訂假別的顯示名稱。內建假別不使用此欄位，顯示文字一律由前端語系字典提供。 */
  customName: trimmedString(100).optional(),
});

/** 下限必須落在單位的格點上，否則永遠湊不出剛好等於下限的時數。 */
const minimumLeaveIsMultipleOfUnit = (v: {
  minimumUnitMinutes: number;
  minimumLeaveMinutes: number;
}) => v.minimumLeaveMinutes % v.minimumUnitMinutes === 0;

export const createLeaveTypeSchema = leaveTypeBase.refine(minimumLeaveIsMultipleOfUnit, {
  message: '最少請假時數必須是最小時數單位的倍數',
  path: ['minimumLeaveMinutes'],
});
export type CreateLeaveTypeInput = z.infer<typeof createLeaveTypeSchema>;

/**
 * 修改假別。code 不在可修改欄位中。
 *
 * 所有欄位選填，因此「下限為單位倍數」需在伺服端合併現值後才能判定，
 * 這裡只做單一欄位的檢核。
 */
export const updateLeaveTypeSchema = leaveTypeBase.omit({ code: true }).partial().extend({
  isActive: z.boolean().optional(),
});
export type UpdateLeaveTypeInput = z.infer<typeof updateLeaveTypeSchema>;

export interface LeaveTypeDetail {
  id: string;
  code: string;
  /** 單次申請不得低於的時數下限 */
  minimumLeaveMinutes: number;
  /** 該假別允許的請假單位 */
  allowedUnits: LeaveUnit[];
  isSystem: boolean;
  isActive: boolean;
  deductsBalance: boolean;
  requiresAttachment: boolean;
  minimumUnitMinutes: number;
  requiredDaysInAdvance: number;
  customName: string | null;
}

/** 假別額度。 */
export interface LeaveBalanceDetail {
  id: string;
  leaveTypeId: string;
  leaveTypeCode: string;
  periodStart: string;
  periodEnd: string;
  expiresAt: string;
  grantedMinutes: number;
  usedMinutes: number;
  availableMinutes: number;
  source: BalanceSource;
  isDeferred: boolean;
  isForfeited: boolean;
  /** 失效時記錄的應折發時數 */
  forfeitedMinutes: number | null;
}

/** 依假別彙總的額度摘要，供個人頁面顯示。 */
export interface LeaveBalanceSummary {
  leaveTypeId: string;
  leaveTypeCode: string;
  grantedMinutes: number;
  usedMinutes: number;
  availableMinutes: number;
  /** 依使用者班表換算的天數，供顯示用 */
  availableDays: number;
  /** 最近一筆即將到期的額度 */
  nextExpiryAt: string | null;
  nextExpiryMinutes: number | null;
}

export interface BalanceTransactionDetail {
  id: string;
  balanceId: string;
  leaveTypeCode: string;
  type: BalanceTransactionType;
  /** 正值為增加，負值為扣減 */
  deltaMinutes: number;
  occurredAt: string;
  reason: string | null;
  operatorId: string | null;
  operatorName: string | null;
  relatedRequestType: string | null;
  relatedRequestId: string | null;
}

/** 管理者手動調整額度。原因必填，且不可使可用時數變成負值。 */
export const adjustBalanceSchema = z.object({
  userId: idSchema,
  leaveTypeId: idSchema,
  deltaMinutes: z.coerce
    .number()
    .int()
    .refine((v) => v !== 0, '調整時數不可為零'),
  reason: reasonSchema,
  /** 加給時可指定到期日；未指定時沿用該假別的預設規則 */
  expiresAt: isoDateSchema.optional(),
});
export type AdjustBalanceInput = z.infer<typeof adjustBalanceSchema>;

export const listBalanceTransactionsQuerySchema = paginationQuerySchema.extend({
  userId: idSchema.optional(),
  leaveTypeId: idSchema.optional(),
});

/**
 * 請假期間的輸入形式。
 *
 * 只有小時假需要時刻；整天與半天的起訖時間由伺服端依班表推導，
 * 因此這裡刻意不接受時刻，避免前端各自推導而與伺服端不一致。
 */
export const leavePeriodShape = {
  unit: z.nativeEnum(LeaveUnit),
  /** 請假的起始日期 */
  startDate: isoDateSchema,
  /** 結束日期。僅整天可跨多日，省略時視同與起始日期相同 */
  endDate: isoDateSchema.optional(),
  /** 小時假的起始時刻 */
  startTime: timeOfDaySchema.optional(),
  /** 小時假的結束時刻 */
  endTime: timeOfDaySchema.optional(),
} as const;

type LeavePeriodInput = {
  unit: LeaveUnit;
  startDate: string;
  endDate?: string;
  startTime?: string;
  endTime?: string;
};

/** 小時假必須提供起訖時刻，其餘單位則不接受時刻。 */
function timeFieldsMatchUnit(v: LeavePeriodInput): boolean {
  const hasTimes = v.startTime !== undefined && v.endTime !== undefined;
  const noTimes = v.startTime === undefined && v.endTime === undefined;
  return v.unit === LeaveUnit.HOURLY ? hasTimes : noTimes;
}

/** 小時假的結束時刻必須晚於起始時刻。 */
function hourlyRangeValid(v: LeavePeriodInput): boolean {
  if (v.unit !== LeaveUnit.HOURLY || !v.startTime || !v.endTime) return true;
  return timeToMinutes(v.endTime) > timeToMinutes(v.startTime);
}

/** 只有整天能跨多日；其餘單位的結束日期必須與起始日期相同。 */
function dateRangeMatchesUnit(v: LeavePeriodInput): boolean {
  if (v.endDate === undefined) return true;
  if (v.unit === LeaveUnit.FULL_DAY) return v.endDate >= v.startDate;
  return v.endDate === v.startDate;
}

const leavePeriodRefinements = <T extends z.ZodTypeAny>(schema: T) =>
  schema
    .refine((v: LeavePeriodInput) => timeFieldsMatchUnit(v), {
      message: '僅小時假需要提供起訖時刻',
      path: ['startTime'],
    })
    .refine((v: LeavePeriodInput) => hourlyRangeValid(v), {
      message: '結束時間必須晚於起始時間',
      path: ['endTime'],
    })
    .refine((v: LeavePeriodInput) => dateRangeMatchesUnit(v), {
      message: '此請假單位僅能申請單一日期',
      path: ['endDate'],
    });

/** 請假單。 */
export const createLeaveRequestSchema = leavePeriodRefinements(
  z.object({
    leaveTypeId: idSchema,
    ...leavePeriodShape,
    reason: trimmedString(500),
    deputyId: idSchema.optional(),
    attachmentId: idSchema.optional(),
  }),
);
export type CreateLeaveRequestInput = z.infer<typeof createLeaveRequestSchema>;

/** 管理者代為建立。可略過提前申請天數限制，但必須填寫原因。 */
export const createLeaveRequestForUserSchema = leavePeriodRefinements(
  z.object({
    userId: idSchema,
    leaveTypeId: idSchema,
    ...leavePeriodShape,
    reason: trimmedString(500),
    deputyId: idSchema.optional(),
    attachmentId: idSchema.optional(),
    adminReason: reasonSchema,
  }),
);
export type CreateLeaveRequestForUserInput = z.infer<typeof createLeaveRequestForUserSchema>;

/** 取消假單。管理者處理已開始的假單時必須填寫原因。 */
export const cancelLeaveRequestSchema = z.object({
  reason: reasonSchema.optional(),
});

/** 送出前的時數試算，讓前端能即時顯示換算結果與可用額度。 */
export const previewLeaveDurationSchema = leavePeriodRefinements(
  z.object({
    userId: idSchema.optional(),
    leaveTypeId: idSchema,
    ...leavePeriodShape,
  }),
);
export type PreviewLeaveDurationInput = z.infer<typeof previewLeaveDurationSchema>;

export interface LeaveDurationPreview {
  /** 依請假單位推導後的實際起訖時間，供前端顯示給使用者確認 */
  startAt: string;
  endAt: string;
  totalMinutes: number;
  /** 逐日的計入時數，供前端說明換算結果 */
  breakdown: { date: string; minutes: number }[];
  availableMinutes: number | null;
  /** 其他待簽核假單已佔用的時數 */
  reservedMinutes: number;
  sufficient: boolean;
}

export const listLeaveRequestsQuerySchema = paginationQuerySchema.extend({
  userId: idSchema.optional(),
  departmentId: idSchema.optional(),
  leaveTypeId: idSchema.optional(),
  status: z.nativeEnum(RequestStatus).optional(),
  from: isoDateSchema.optional(),
  to: isoDateSchema.optional(),
});
export type ListLeaveRequestsQuery = z.infer<typeof listLeaveRequestsQuerySchema>;

export interface LeaveRequestDetail {
  id: string;
  userId: string;
  userName: string;
  /** 建立時所選的請假單位 */
  unit: LeaveUnit;
  departmentName: string | null;
  leaveTypeId: string;
  leaveTypeCode: string;
  startAt: string;
  endAt: string;
  totalMinutes: number;
  reason: string;
  status: RequestStatus;
  deputyId: string | null;
  deputyName: string | null;
  deputyStatus: DeputyStatus | null;
  deputyRejectionReason: string | null;
  attachmentId: string | null;
  attachmentFileName: string | null;
  createdByAdminId: string | null;
  createdAt: string;
  updatedAt: string;
}

/** 代理人接受或拒絕。拒絕時必須填寫原因。 */
export const respondToDeputySchema = z
  .object({
    accept: z.boolean(),
    reason: z.string().trim().max(500).optional(),
  })
  .refine((v) => v.accept || (v.reason !== undefined && v.reason.length > 0), {
    message: '拒絕代理時必須填寫原因',
    path: ['reason'],
  });
export type RespondToDeputyInput = z.infer<typeof respondToDeputySchema>;

/** 更換代理人。 */
export const changeDeputySchema = z.object({
  deputyId: idSchema,
  /** 管理者更換已核准假單的代理人時必填 */
  adminReason: reasonSchema.optional(),
});
export type ChangeDeputyInput = z.infer<typeof changeDeputySchema>;

export interface DeputyAssignmentDetail {
  leaveRequestId: string;
  requesterId: string;
  requesterName: string;
  deputyId: string;
  deputyName: string;
  startAt: string;
  endAt: string;
  status: DeputyStatus;
  rejectionReason: string | null;
  respondedAt: string | null;
}
