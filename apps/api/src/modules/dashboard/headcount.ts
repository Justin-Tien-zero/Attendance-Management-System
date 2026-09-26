import { addDays, diffDays } from '../../lib/datetime';

/**
 * 人力指標的純函式層。
 *
 * 在職與否一律由到職日與離職日推導，不維護人數快照表：補登過去的離職日時，
 * 歷史的人數趨勢必須跟著修正，快照做不到這件事。
 */

export interface EmploymentSpan {
  /** 到職日（業務日期字串） */
  hireDate: string;
  /** 離職日。為 null 表示仍在職 */
  terminationDate: string | null;
}

/**
 * 某人在某一業務日期是否在職。
 *
 * 離職日當天仍視為在職，隔日起才離開——與「最後工作日」的實務認知一致。
 */
export function isEmployedOn(span: EmploymentSpan, date: string): boolean {
  if (span.hireDate > date) return false;
  if (span.terminationDate && span.terminationDate < date) return false;
  return true;
}

/** 某一日的在職人數。 */
export function headcountOn(spans: readonly EmploymentSpan[], date: string): number {
  return spans.filter((s) => isEmployedOn(s, date)).length;
}

/**
 * 期間內的離職人數。
 *
 * 沒有離職日的離職者不計入：無從判定其離職落在哪一期間，計入會讓任一期間的
 * 數字都偏高。
 */
export function leftDuring(spans: readonly EmploymentSpan[], from: string, to: string): number {
  return spans.filter(
    (s) => s.terminationDate && s.terminationDate >= from && s.terminationDate <= to,
  ).length;
}

/**
 * 離職率 = 期間離職人數 ÷ ((期初在職 + 期末在職) ÷ 2) × 100。
 *
 * 分母為 0 時回傳 null 表示不適用，而非 0——沒有人的期間談不上離職率。
 */
export function attritionRate(
  left: number,
  headcountAtStart: number,
  headcountAtEnd: number,
): number | null {
  const average = (headcountAtStart + headcountAtEnd) / 2;
  if (average === 0) return null;
  return round2((left / average) * 100);
}

/**
 * 期末在職者的平均年資（月）。
 *
 * 離職者不計入：平均年資回答的是「現在留下來的人待多久了」。
 * 以天數換算為月，一個月固定取 30.44 天（365.25 / 12），避免逐月加總的累積誤差。
 */
export function avgTenureMonths(spans: readonly EmploymentSpan[], asOf: string): number | null {
  const active = spans.filter((s) => isEmployedOn(s, asOf));
  if (active.length === 0) return null;
  const totalDays = active.reduce((sum, s) => sum + diffDays(s.hireDate, asOf), 0);
  return round2(totalDays / active.length / 30.44);
}

/** 依月或依年切出人數趨勢的取樣點，最後一點以期間結束日為準。 */
export function trendCheckpoints(
  from: string,
  to: string,
  interval: 'month' | 'year',
): { label: string; asOf: string }[] {
  const points: { label: string; asOf: string }[] = [];
  let cursor = from;

  while (cursor <= to) {
    const boundary = interval === 'month' ? endOfMonth(cursor) : endOfYear(cursor);
    const asOf = boundary > to ? to : boundary;
    points.push({ label: interval === 'month' ? cursor.slice(0, 7) : cursor.slice(0, 4), asOf });
    cursor = addDays(boundary, 1);
  }

  return points;
}

/** 該日期所屬月份的最後一日。 */
export function endOfMonth(date: string): string {
  const [year, month] = date.split('-').map(Number);
  // 下個月的第 0 天即本月最後一天
  const last = new Date(Date.UTC(year!, month!, 0));
  return last.toISOString().slice(0, 10);
}

/** 該日期所屬年度的最後一日。 */
export function endOfYear(date: string): string {
  return date.slice(0, 4) + '-12-31';
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
