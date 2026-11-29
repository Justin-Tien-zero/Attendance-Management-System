import { addDays } from '../../lib/datetime';

/**
 * 換班銜接檢核的純函式。
 *
 * 規則：連續兩個日曆日皆為工作日時，前一日的班別與隔日的班別不得構成禁止組合。
 * 中間隔著非工作日（例如週末）不檢核——休息日本身就是兩班之間的緩衝。
 */

/** 某使用者某一日的班別。輸入必須已套用本次批次的調班。 */
export interface DayShift {
  date: string;
  isWorkingDay: boolean;
  scheduleId: string;
  code: string | null;
}

export interface TransitionViolation {
  /** 違規的隔日 */
  date: string;
  fromCode: string | null;
  toCode: string | null;
}

/** 禁止組合的查詢鍵。 */
export function transitionKey(fromScheduleId: string, toScheduleId: string): string {
  return `${fromScheduleId}>${toScheduleId}`;
}

/**
 * 找出第一筆違規。
 *
 * changedDates 為本次實際變更的日期：只檢核至少一端落在其中的相鄰組合。
 * 未被本次觸及的既有組合即使違規（例如管理者改了基本班表）也不擋下，
 * 否則排班者改一個無關的日子會被別處的舊問題卡住。
 */
export function findTransitionViolation(
  days: DayShift[],
  forbidden: ReadonlySet<string>,
  changedDates: ReadonlySet<string>,
): TransitionViolation | null {
  const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date));

  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1]!;
    const next = sorted[i]!;
    if (addDays(prev.date, 1) !== next.date) continue;
    if (!prev.isWorkingDay || !next.isWorkingDay) continue;
    if (!changedDates.has(prev.date) && !changedDates.has(next.date)) continue;
    if (forbidden.has(transitionKey(prev.scheduleId, next.scheduleId))) {
      return { date: next.date, fromCode: prev.code, toCode: next.code };
    }
  }
  return null;
}
