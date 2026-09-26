/**
 * 缺勤（曠職）的判定。
 *
 * 月報與人力儀表板共用同一個判定，否則同一份資料在兩頁會給出不同的數字。
 * 抽成純函式而非讓兩邊各自複製，是兩者能對帳的唯一保證。
 *
 * 缺勤的定義：該日是工作日、已經過去、沒有任何打卡紀錄，且不是整日請假。
 * 未來的工作日不算缺勤——那一天還沒到，沒打卡是理所當然的。
 */

export interface AbsenceInput {
  /** 業務日期（YYYY-MM-DD） */
  date: string;
  /** 今日的業務日期。date 不早於今日時一律不算缺勤 */
  today: string;
  isWorkingDay: boolean;
  /** 該日是否有出勤紀錄（有任一側打卡即為 true） */
  hasRecord: boolean;
  /** 該日是否被已核准的假單完整涵蓋 */
  fullyOnLeave: boolean;
}

/** 判定某一日是否計為缺勤。 */
export function isAbsentDay(input: AbsenceInput): boolean {
  if (!input.isWorkingDay) return false;
  if (input.hasRecord) return false;
  if (input.fullyOnLeave) return false;
  return input.date < input.today;
}
