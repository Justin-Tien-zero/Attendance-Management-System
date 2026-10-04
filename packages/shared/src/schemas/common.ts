import { z } from 'zod';
import { type Locale, SUPPORTED_LOCALES } from '../enums';

/**
 * 共用的基礎 schema。
 *
 * 這些 schema 同時用於後端的請求驗證與前端的表單驗證，確保兩端的規則不會分歧。
 */

/** 資料識別碼一律使用 UUID。 */
export const idSchema = z.string().uuid();

/** 語系代碼。 */
export const localeSchema = z.enum(SUPPORTED_LOCALES as [Locale, ...Locale[]]);

/** 業務日期（不含時間），格式 YYYY-MM-DD，以 Asia/Taipei 解讀。 */
export const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式須為 YYYY-MM-DD')
  .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)), '日期不存在');

/** 時間點，ISO 8601 且必須帶時區位移。 */
export const isoDateTimeSchema = z.string().datetime({ offset: true });

/** 一天之內的時刻，格式 HH:mm（24 小時制）。 */
export const timeOfDaySchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, '時刻格式須為 HH:mm');

/** HH:mm → 距午夜的分鐘數。 */
export function timeToMinutes(time: string): number {
  const [hours, minutes] = time.split(':').map(Number);
  return hours! * 60 + minutes!;
}

/** 距午夜的分鐘數 → HH:mm。超過一日的分鐘數會先取模。 */
export function minutesToTime(minutes: number): string {
  const m = ((minutes % 1440) + 1440) % 1440;
  return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
}

/**
 * 把班次與休息時段放到同一條時間軸上。
 *
 * 跨日班的下班時刻落在隔日，休息時刻若早於上班時刻同樣屬於隔日，
 * 兩者都要加一天才能比較。非跨日班不做調整，錯置的休息時段才會如實被判為越界。
 */
export function normalizeShiftWindows(
  startMinute: number,
  endMinute: number,
  breakStartMinute: number,
  breakEndMinute: number,
): { shiftStart: number; shiftEnd: number; breakStart: number; breakEnd: number } {
  const overnight = endMinute <= startMinute;
  return {
    shiftStart: startMinute,
    shiftEnd: overnight ? endMinute + 1440 : endMinute,
    breakStart:
      overnight && breakStartMinute < startMinute ? breakStartMinute + 1440 : breakStartMinute,
    breakEnd: overnight && breakEndMinute < startMinute ? breakEndMinute + 1440 : breakEndMinute,
  };
}

/** 休息開始與結束相同即表示沒有休息時段。 */
export function hasBreakWindow(breakStartMinute: number, breakEndMinute: number): boolean {
  return breakStartMinute !== breakEndMinute;
}

/** 休息時段是否完整落在班次區間內。沒有休息時段時恆為真。 */
export function isBreakWithinShift(
  startMinute: number,
  endMinute: number,
  breakStartMinute: number,
  breakEndMinute: number,
): boolean {
  if (!hasBreakWindow(breakStartMinute, breakEndMinute)) return true;
  const w = normalizeShiftWindows(startMinute, endMinute, breakStartMinute, breakEndMinute);
  return w.breakStart >= w.shiftStart && w.breakEnd <= w.shiftEnd;
}

/** 休息時段的長度（分鐘）。結束早於開始時回傳 0，由 schema 另行拒絕。 */
export function breakSpanMinutes(breakStartMinute: number, breakEndMinute: number): number {
  if (!hasBreakWindow(breakStartMinute, breakEndMinute)) return 0;
  const diff = breakEndMinute - breakStartMinute;
  return diff > 0 ? diff : diff + 1440;
}

/** 非空字串，兩端空白會被去除。 */
export const trimmedString = (max: number) => z.string().trim().min(1).max(max);

/** 必填的操作原因。管理者的補登、調整、撤銷等操作一律要求填寫。 */
export const reasonSchema = z
  .string()
  .trim()
  .min(1, '必須填寫原因')
  .max(500, '原因長度不可超過 500 字');

/** 選填的簽核意見。 */
export const commentSchema = z.string().trim().max(500).optional();

/** 分頁查詢參數。 */
export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(20),
});
export type PaginationQuery = z.infer<typeof paginationQuerySchema>;

/** 排序方向。 */
export const sortOrderSchema = z.enum(['asc', 'desc']).default('desc');

/** 日期區間查詢。結束日不得早於起始日。 */
export const dateRangeQuerySchema = z
  .object({
    from: isoDateSchema,
    to: isoDateSchema,
  })
  .refine((v) => v.from <= v.to, {
    message: '結束日不得早於起始日',
    path: ['to'],
  });

/** 年月查詢，用於月度報表。 */
export const yearMonthQuerySchema = z.object({
  year: z.coerce.number().int().min(2000).max(2100),
  month: z.coerce.number().int().min(1).max(12),
});
export type YearMonthQuery = z.infer<typeof yearMonthQuerySchema>;

/** 分頁回應的外層結構。 */
export interface PaginatedResult<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

/** 供前端顯示的使用者精簡資料。 */
export interface UserSummary {
  id: string;
  name: string;
  employeeNo: string;
  email: string;
  departmentId: string | null;
  departmentName: string | null;
}

/**
 * 查詢字串裡的布林值。
 *
 * **不要用 `z.coerce.boolean()`**：它走的是 JS 的真假值判定，而查詢字串送來的
 * 一律是字串——`Boolean('false')` 是 `true`，於是 `?flag=false` 會被讀成開啟。
 * 這個 schema 只把明確表示否定的字串當成 false，其餘比照 env.ts 的既有寫法。
 */
export const booleanQuerySchema = z
  .union([z.boolean(), z.enum(['true', 'false', '1', '0', 'yes', 'no'])])
  .transform((v) => (typeof v === 'boolean' ? v : v === 'true' || v === '1' || v === 'yes'));
