import {
  minutesToTime,
  MOBILITY_COUNTRY_TIMEZONES,
  MobilityOffsetUnit,
  type MobilityCountry,
} from '@ams/shared';
import dayjs from 'dayjs';
import timezonePlugin from 'dayjs/plugin/timezone';
import utcPlugin from 'dayjs/plugin/utc';
import { addDays } from '../../lib/datetime';

dayjs.extend(utcPlugin);
dayjs.extend(timezonePlugin);

/**
 * 派駐地時間。
 *
 * 外派的日期與時刻是**派駐地的牆上時間**，與出缺勤的「Asia/Taipei 業務日期」是不同的東西。
 * 本模組的每個函式都要求明確的時區參數、沒有預設值，也不引用 toBusinessDate：
 * 讓「忘了帶時區而默默算成台灣時間」在編譯期就不可能發生。
 *
 * 只有 addDays 沿用 lib/datetime——它只對日期字串做日曆運算，與時區無關。
 */

/** 派駐國的時區。國家已由 schema 與匯入檢核限定在時區表內，查不到代表資料損毀。 */
export function hostTimezoneOf(country: string): string {
  const timeZone = MOBILITY_COUNTRY_TIMEZONES[country as MobilityCountry];
  if (!timeZone) throw new Error(`未知的派駐國：${country}`);
  return timeZone;
}

/** 某日期在某時區的零時。 */
function startOfLocalDay(date: string, timeZone: string): number {
  return dayjs.tz(`${date}T00:00:00`, timeZone).valueOf();
}

export interface AnchorTime {
  /** 派駐地的日期 YYYY-MM-DD */
  occurredOn: string;
  /** 距派駐地午夜的分鐘數；null 表示未記錄時刻 */
  occurredMinute: number | null;
}

/**
 * 計算待辦的到期時間點。
 *
 *   - 以日計：事件發生日加上偏移日數，該日在派駐地結束之時（23:59:59.999）。
 *     「抵達後 14 日內」即抵達日 + 14 日當天結束，與「初日不算入」的計算一致。
 *   - 以小時計：事件發生時間點加上偏移小時數。未記錄時刻時以當地零時起算，
 *     這會得出可能最早的期限——寧可提早提醒，也不要讓期限晚於實際。
 *
 * 期限一律以日曆天與小時計算，不依派駐地的工作日或國定假日順延。
 */
export function computeDueAt(
  anchor: AnchorTime,
  offset: { value: number; unit: string },
  timeZone: string,
): Date {
  if (offset.unit === MobilityOffsetUnit.DAY) {
    const dueDate = addDays(anchor.occurredOn, offset.value);
    // 以「隔天零時減 1 毫秒」表示當天結束，避開時區外掛 endOf 在非本地時區下的已知問題
    return new Date(startOfLocalDay(addDays(dueDate, 1), timeZone) - 1);
  }
  const occurredAt = dayjs.tz(
    `${anchor.occurredOn}T${minutesToTime(anchor.occurredMinute ?? 0)}:00`,
    timeZone,
  );
  return occurredAt.add(offset.value, 'hour').toDate();
}

/** 某時間點在派駐地的日期。 */
export function hostDateOf(instant: Date, timeZone: string): string {
  return dayjs(instant).tz(timeZone).format('YYYY-MM-DD');
}

/**
 * 到期時間的呈現。以日計的期限只顯示日期（23:59:59.999 是實作細節，不是給人看的時刻），
 * 以小時計的期限顯示到分鐘。時區標示由呼叫端依語系加上。
 */
export function formatHostDue(dueAt: Date, unit: string, timeZone: string): string {
  const local = dayjs(dueAt).tz(timeZone);
  return unit === MobilityOffsetUnit.DAY
    ? local.format('YYYY-MM-DD')
    : local.format('YYYY-MM-DD HH:mm');
}
