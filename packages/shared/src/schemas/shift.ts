import { z } from 'zod';
import type { ShiftLockReason } from '../enums';
import { idSchema, isoDateSchema } from './common';

/**
 * 逐日調班。
 *
 * 使用者綁定的班表稱為「基本班表」；調班只覆寫某一天套用的班別，
 * 不改變該日是否為工作日（仍由基本班表的工作日與公司行事曆決定）。
 */

/** 單次批次調班的筆數上限。一個 30 人的部門排一個月約 900 格。 */
export const SHIFT_ASSIGNMENT_BATCH_MAX = 1000;

/** 排班表單次可查詢的天數上限。 */
export const SHIFT_ROSTER_MAX_DAYS = 62;

/** 單筆調班。workScheduleId 為 null 表示清除調班、回到基本班表。 */
export const shiftAssignmentItemSchema = z.object({
  userId: idSchema,
  date: isoDateSchema,
  workScheduleId: idSchema.nullable(),
});
export type ShiftAssignmentItem = z.infer<typeof shiftAssignmentItemSchema>;

/**
 * 批次調班。整批為一個單位：任一筆不符規則即整批拒絕。
 *
 * 同一人同一日出現兩次時語意不明（以哪一筆為準？），直接拒絕。
 */
export const assignShiftsSchema = z.object({
  items: z
    .array(shiftAssignmentItemSchema)
    .min(1, '至少需一筆調班')
    .max(SHIFT_ASSIGNMENT_BATCH_MAX)
    .refine(
      (items) => new Set(items.map((i) => `${i.userId}|${i.date}`)).size === items.length,
      '同一人同一日不可重複',
    ),
  reason: z
    .string()
    .trim()
    .max(500)
    .optional()
    .transform((v) => (v ? v : undefined)),
});
export type AssignShiftsInput = z.infer<typeof assignShiftsSchema>;

export interface AssignShiftsResult {
  /** 實際改變班別的筆數。指定為原本就適用的班別者不計入 */
  changed: number;
}

/** 排班表查詢。 */
export const shiftRosterQuerySchema = z
  .object({
    departmentId: idSchema,
    from: isoDateSchema,
    to: isoDateSchema,
  })
  .refine((v) => v.from <= v.to, { message: '結束日不得早於起始日', path: ['to'] });
export type ShiftRosterQuery = z.infer<typeof shiftRosterQuerySchema>;

/** 排班表的一格：某位成員某一日。 */
export interface ShiftRosterCell {
  date: string;
  isWorkingDay: boolean;
  /** 該日適用的班表 */
  scheduleId: string;
  scheduleCode: string | null;
  /** 該日班別來自調班 */
  isAdjusted: boolean;
  holidayName: string | null;
  /** 不可調整的原因；null 表示可調整 */
  lockedReason: ShiftLockReason | null;
}

export interface ShiftRosterMember {
  userId: string;
  name: string;
  employeeNo: string;
  baseScheduleId: string;
  baseScheduleCode: string | null;
  cells: ShiftRosterCell[];
}

/** 排班表可選用的班別。 */
export interface ShiftOption {
  id: string;
  code: string | null;
  name: string;
  startTime: string;
  endTime: string;
}

export interface ShiftRosterResponse {
  departmentId: string;
  from: string;
  to: string;
  members: ShiftRosterMember[];
  schedules: ShiftOption[];
  /** 換班銜接禁止組合，供前端在送出前預先標示違規 */
  forbiddenTransitions: { fromScheduleId: string; toScheduleId: string }[];
}

/** 目前使用者可排班的部門。管理者為所有啟用中的部門。 */
export interface ShiftEditableDepartment {
  id: string;
  name: string;
}

/** 換班銜接禁止組合：前一日為 from 班、隔日不得為 to 班。 */
export const createShiftTransitionRuleSchema = z.object({
  fromScheduleId: idSchema,
  toScheduleId: idSchema,
});
export type CreateShiftTransitionRuleInput = z.infer<typeof createShiftTransitionRuleSchema>;

export interface ShiftTransitionRuleDetail {
  id: string;
  fromScheduleId: string;
  fromCode: string | null;
  fromName: string;
  toScheduleId: string;
  toCode: string | null;
  toName: string;
  createdAt: string;
}

/** 管理者整組取代某使用者的調班授權部門。空陣列表示移除調班權限。 */
export const setShiftEditorDepartmentsSchema = z.object({
  departmentIds: z
    .array(idSchema)
    .max(200)
    .refine((v) => new Set(v).size === v.length, '部門不可重複'),
});
export type SetShiftEditorDepartmentsInput = z.infer<typeof setShiftEditorDepartmentsSchema>;

export interface ShiftEditorDepartmentsResponse {
  departmentIds: string[];
}
