import { addDays } from '../../lib/datetime';

/**
 * 特休年資級距的純計算。
 *
 * 級距以資料表儲存（勞基法修法時新增一組生效日即可），此處只負責套用規則。
 */

export interface TierSpec {
  minServiceMonths: number;
  /** null 表示無上限 */
  maxServiceMonths: number | null;
  grantedDays: number;
  /** 超過 minServiceMonths 後每滿一年加給的天數，僅最後一級使用 */
  incrementDaysPerYear: number | null;
  maxDays: number | null;
}

/**
 * 計算兩個業務日期之間的完整月數。
 *
 * 以「同日」為滿月基準：1/15 到職，2/15 滿一個月、2/14 仍是零個月。
 * 月底到職（如 1/31）在沒有 31 日的月份以該月最後一天為準。
 */
export function fullMonthsBetween(from: string, to: string): number {
  const [fy, fm, fd] = from.split('-').map(Number) as [number, number, number];
  const [ty, tm, td] = to.split('-').map(Number) as [number, number, number];

  let months = (ty - fy) * 12 + (tm - fm);
  // 目標月的「同日」尚未到達時不算滿月；月底到職則以目標月的最後一天為準
  const lastDayOfTargetMonth = new Date(Date.UTC(ty, tm, 0)).getUTCDate();
  const anniversaryDay = Math.min(fd, lastDayOfTargetMonth);
  if (td < anniversaryDay) months -= 1;

  return Math.max(0, months);
}

/**
 * 依年資月數選出適用的級距。
 *
 * 級距依 minServiceMonths 遞增排序後，取最後一個 min <= months 的級距；
 * 若該級距有上限且 months >= max，則屬於下一級（迴圈自然處理）。
 */
export function tierForServiceMonths(months: number, tiers: TierSpec[]): TierSpec | null {
  const sorted = [...tiers].sort((a, b) => a.minServiceMonths - b.minServiceMonths);
  let matched: TierSpec | null = null;
  for (const tier of sorted) {
    if (months >= tier.minServiceMonths) matched = tier;
  }
  return matched;
}

/**
 * 依年資月數計算應核給的特休天數。未達最低級距回傳 0。
 *
 * 最後一級（無上限）每滿一年加給 incrementDaysPerYear，最多至 maxDays。
 */
export function annualLeaveDays(months: number, tiers: TierSpec[]): number {
  const tier = tierForServiceMonths(months, tiers);
  if (!tier) return 0;

  let days = tier.grantedDays;
  if (tier.maxServiceMonths === null && tier.incrementDaysPerYear) {
    const extraYears = Math.floor((months - tier.minServiceMonths) / 12);
    days += extraYears * tier.incrementDaysPerYear;
  }
  if (tier.maxDays !== null) days = Math.min(days, tier.maxDays);
  return days;
}

/**
 * 列出到職日至指定日期之間，所有應已核給特休的「級距週年日」。
 *
 * 每個級距在使用者達到其 minServiceMonths 的那一天核給一次；十年以上的級距
 * 則每滿一年核給一次。回傳 { periodStart, months } 供核給程序逐筆處理，
 * 冪等性由資料庫的部分唯一索引（同人、同假別、同期間起日）保證。
 */
export function statutoryGrantDates(
  hireDate: string,
  asOf: string,
  tiers: TierSpec[],
): { periodStart: string; serviceMonths: number; days: number }[] {
  const totalMonths = fullMonthsBetween(hireDate, asOf);
  const sorted = [...tiers].sort((a, b) => a.minServiceMonths - b.minServiceMonths);
  const grants: { periodStart: string; serviceMonths: number; days: number }[] = [];

  for (const tier of sorted) {
    if (totalMonths < tier.minServiceMonths) break;

    if (tier.maxServiceMonths !== null) {
      grants.push({
        periodStart: addMonths(hireDate, tier.minServiceMonths),
        serviceMonths: tier.minServiceMonths,
        days: annualLeaveDays(tier.minServiceMonths, tiers),
      });
    } else {
      // 開放級距：從 minServiceMonths 起每 12 個月核給一次
      for (let m = tier.minServiceMonths; m <= totalMonths; m += 12) {
        grants.push({
          periodStart: addMonths(hireDate, m),
          serviceMonths: m,
          days: annualLeaveDays(m, tiers),
        });
      }
    }
  }

  return grants;
}

/** 業務日期加上指定月數，月底到職以目標月最後一天為準。 */
export function addMonths(date: string, months: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const total = m - 1 + months;
  const ty = y + Math.floor(total / 12);
  const tm = (total % 12) + 1;
  const lastDay = new Date(Date.UTC(ty, tm, 0)).getUTCDate();
  const td = Math.min(d, lastDay);
  return `${ty}-${String(tm).padStart(2, '0')}-${String(td).padStart(2, '0')}`;
}

/** 特休額度的預設到期日：期間起日起算一年的前一天。 */
export function defaultAnnualExpiry(periodStart: string): string {
  return addDays(addMonths(periodStart, 12), -1);
}
