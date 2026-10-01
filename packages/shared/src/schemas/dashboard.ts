import { z } from 'zod';
import type { Gender } from '../enums';
import { idSchema, isoDateSchema } from './common';

/**
 * 人力與出勤儀表板的契約。
 *
 * 所有指標共用同一組期間與同一個可視範圍：管理者為全公司，主管為其管理鏈下層。
 * 儀表板不做預先彙總，數字一律由原始紀錄即時計算。
 */

/**
 * 期間長度上限。
 *
 * 這頁沒有快取，逐日矩陣是「使用者數 × 天數」，不設上限時選取數年會讓
 * 記憶體與運算時間失控。366 天足以涵蓋「今年」與任意單一年度。
 */
export const DASHBOARD_MAX_RANGE_DAYS = 366;

/**
 * 人力指標的期間長度上限。
 *
 * 人力指標沒有逐日矩陣：在職與否由到職日與離職日推導，趨勢只在數個檢查點上
 * 各算一次人數，成本是「使用者數 × 檢查點數」而非「使用者數 × 天數」。
 * 它也不需要出勤紀錄、行事曆與假單，因此載入量與期間長度無關。
 * 上限因此可以放寬到足以涵蓋近 5 年的人數趨勢。
 *
 * 出勤指標不適用這個值——那一邊的逐日矩陣仍受 DASHBOARD_MAX_RANGE_DAYS 約束。
 */
export const DASHBOARD_MAX_WORKFORCE_RANGE_DAYS = 1900;

/** 未指派部門或未指派班別的分組鍵。以固定字串表示而非 null，便於前端對照字典。 */
export const UNASSIGNED_GROUP_KEY = 'unassigned';

/** 含頭含尾的天數。只作用於 YYYY-MM-DD 字串，不引入時區概念。 */
export function inclusiveDayCount(from: string, to: string): number {
  const start = Date.parse(from + 'T00:00:00Z');
  const end = Date.parse(to + 'T00:00:00Z');
  return Math.floor((end - start) / 86_400_000) + 1;
}

/**
 * 期間是否超過上限。
 *
 * 不寫成 schema 的 refine：那樣只會得到通用的驗證失敗，前端就無法顯示
 * 「本次 N 天、上限 M 天」。改由伺服端檢核並回傳帶參數的專屬錯誤代碼。
 */
export function exceedsMaxRange(
  from: string,
  to: string,
  maxDays: number = DASHBOARD_MAX_RANGE_DAYS,
): boolean {
  return inclusiveDayCount(from, to) > maxDays;
}

/** 儀表板的期間查詢。省略時由伺服端以當月補上。 */
export const dashboardRangeQuerySchema = z
  .object({
    from: isoDateSchema.optional(),
    to: isoDateSchema.optional(),
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to, {
    message: '結束日不得早於起始日',
    path: ['to'],
  });
export type DashboardRangeQuery = z.infer<typeof dashboardRangeQuerySchema>;

/** 每日明細的分組維度。 */
export const DashboardDimension = {
  DEPARTMENT: 'department',
  SHIFT: 'shift',
} as const;
export type DashboardDimension = (typeof DashboardDimension)[keyof typeof DashboardDimension];

export const ALL_DASHBOARD_DIMENSIONS: readonly DashboardDimension[] =
  Object.values(DashboardDimension);

/** HC Growth 的彙總單位。 */
export const DashboardInterval = {
  MONTH: 'month',
  YEAR: 'year',
} as const;
export type DashboardInterval = (typeof DashboardInterval)[keyof typeof DashboardInterval];

export const dailyAttendanceQuerySchema = dashboardRangeQuerySchema.and(
  z.object({
    dimension: z.nativeEnum(DashboardDimension).default(DashboardDimension.DEPARTMENT),
    /** 只看單一部門。與 dimension=department 搭配 */
    departmentId: idSchema.optional(),
    /** 只看單一班別，值為班表代碼或未指派的分組鍵。與 dimension=shift 搭配 */
    scheduleCode: z.string().trim().max(20).optional(),
  }),
);
export type DailyAttendanceQuery = z.infer<typeof dailyAttendanceQuerySchema>;

export const workforceQuerySchema = dashboardRangeQuerySchema.and(
  z.object({
    interval: z.nativeEnum(DashboardInterval).default(DashboardInterval.MONTH),
  }),
);
export type WorkforceQuery = z.infer<typeof workforceQuerySchema>;

/** 伺服端實際採用的期間。前端據此標示統計涵蓋到哪一天。 */
export interface DashboardPeriod {
  from: string;
  to: string;
  /**
   * 出勤指標實際統計到的結束日，為 to 與今日之較早者。
   *
   * 未來的工作日不會被判定為缺勤，若計入分母會讓出勤率被灌水，
   * 因此出勤相關數字只統計到這一天。人力指標不受此限。
   */
  attendanceThrough: string;
}

/** 人力指標。無在職者時 attritionRate 為 null，表示不適用而非 0。 */
export interface WorkforceSummary {
  /** 期末仍在職的人數 */
  totalEmployees: number;
  /** 期初在職人數 */
  headcountAtStart: number;
  /** 期間內離職的人數，依離職日落在期間內判定 */
  employeesLeft: number;
  /** 期間離職人數 ÷ ((期初 + 期末) ÷ 2) × 100，分母為 0 時為 null */
  attritionRate: number | null;
  /** 期末在職者的平均年資（月），無在職者時為 null */
  avgTenureMonths: number | null;
}

/** HC Growth 的一個點位。 */
export interface HeadcountPoint {
  /** 依月為 YYYY-MM、依年為 YYYY */
  label: string;
  /** 該區間最後一日（期間結束於區間中時為期間結束日） */
  asOf: string;
  headcount: number;
}

/** 環圈圖的一項。 */
export interface CompositionSlice {
  key: string;
  count: number;
  /** 占期末在職總人數的百分比 */
  percentage: number;
}

export interface WorkforceResponse {
  period: DashboardPeriod;
  summary: WorkforceSummary;
  interval: DashboardInterval;
  headcountTrend: HeadcountPoint[];
  genderComposition: CompositionSlice[];
  departmentComposition: CompositionSlice[];
}

/** 一個分組的出勤率。expectedDays 為 0 時 rate 為 null。 */
export interface AttendanceGroup {
  key: string;
  label: string;
  expectedDays: number;
  absentDays: number;
  attendedDays: number;
  rate: number | null;
  /** 該分組涵蓋的人數 */
  headcount: number;
}

export interface AttendanceResponse {
  period: DashboardPeriod;
  overall: AttendanceGroup;
  byDepartment: AttendanceGroup[];
  byShift: AttendanceGroup[];
}

/** 每日明細的一列。 */
export interface DashboardDailyRow {
  date: string;
  expectedHeadcount: number;
  attendedHeadcount: number;
  absentHeadcount: number;
  rate: number | null;
}

export interface DailyAttendanceResponse {
  period: DashboardPeriod;
  dimension: DashboardDimension;
  /** 實際套用的單一分組；未指定時為 null 表示涵蓋全部 */
  groupKey: string | null;
  rows: DashboardDailyRow[];
  totals: {
    expectedDays: number;
    attendedDays: number;
    absentDays: number;
    rate: number | null;
  };
}

/** 性別組成的分組鍵即性別代碼。 */
export type GenderSliceKey = Gender;
