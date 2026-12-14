import dayjs from 'dayjs';
import timezonePlugin from 'dayjs/plugin/timezone';
import utcPlugin from 'dayjs/plugin/utc';

dayjs.extend(utcPlugin);
dayjs.extend(timezonePlugin);

/**
 * 時區處理。
 *
 * 全系統的規則：時間點一律以 UTC 儲存，「業務日期」則是該時間點在公司時區下
 * 所屬的日期。兩者語意不同，混用會讓跨日班的打卡歸戶到錯誤的日子。
 */

export const APP_TIMEZONE = process.env.APP_TIMEZONE ?? 'Asia/Taipei';

/** 取得某時間點在公司時區下的業務日期字串（YYYY-MM-DD）。 */
export function toBusinessDate(instant: Date, timezone: string = APP_TIMEZONE): string {
  return dayjs(instant).tz(timezone).format('YYYY-MM-DD');
}

/**
 * 將業務日期字串轉為可存入 date 欄位的 Date。
 *
 * date 欄位不帶時區，以 UTC 午夜表示可避免驅動程式做非預期的時區位移。
 */
export function fromBusinessDate(date: string): Date {
  return new Date(date + 'T00:00:00.000Z');
}

/** 取得 date 欄位讀回後的業務日期字串。 */
export function businessDateToString(value: Date): string {
  return value.toISOString().slice(0, 10);
}

/** 業務日期加上指定天數。 */
export function addDays(date: string, days: number): string {
  return dayjs(date + 'T00:00:00.000Z')
    .add(days, 'day')
    .format('YYYY-MM-DD');
}

/** 兩個業務日期相差的天數。 */
export function diffDays(from: string, to: string): number {
  return dayjs(to + 'T00:00:00.000Z').diff(dayjs(from + 'T00:00:00.000Z'), 'day');
}

/** 取得業務日期是星期幾（0 為週日，與 JavaScript 的 getDay() 一致）。 */
export function weekdayOf(date: string): number {
  return dayjs(date + 'T00:00:00.000Z')
    .utc()
    .day();
}

/**
 * 將業務日期與「距午夜的分鐘數」組合為實際時間點。
 * 用於把班表的上下班時刻對應到某一天的絕對時間。
 */
export function atMinuteOfDay(
  date: string,
  minuteOfDay: number,
  timezone: string = APP_TIMEZONE,
): Date {
  return dayjs
    .tz(date + ' 00:00', timezone)
    .add(minuteOfDay, 'minute')
    .toDate();
}

/** 取得某時間點在公司時區下距午夜的分鐘數。 */
export function minuteOfDay(instant: Date, timezone: string = APP_TIMEZONE): number {
  const local = dayjs(instant).tz(timezone);
  return local.hour() * 60 + local.minute();
}

/**
 * 以公司時區格式化供人閱讀的日期時間，用於郵件與匯出檔案。
 *
 * 中文與日文共用「YYYY年MM月DD日」的西曆寫法（日文不使用和曆，見 i18n 規格），
 * 因此只有英文另走一支。
 */
export function formatDateTime(
  instant: Date,
  locale: string,
  timezone: string = APP_TIMEZONE,
): string {
  const local = dayjs(instant).tz(timezone);
  return locale === 'en' ? local.format('YYYY/MM/DD HH:mm') : local.format('YYYY年MM月DD日 HH:mm');
}

/** 以公司時區格式化日期（不含時間）。 */
export function formatDate(instant: Date, locale: string, timezone: string = APP_TIMEZONE): string {
  const local = dayjs(instant).tz(timezone);
  return locale === 'en' ? local.format('YYYY/MM/DD') : local.format('YYYY年MM月DD日');
}

/** 將分鐘數格式化為「N 小時 M 分」，供郵件與報表顯示。 */
export function formatMinutes(minutes: number, locale: string): string {
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  if (locale === 'en') {
    if (hours === 0) return `${mins} min`;
    return mins === 0 ? `${hours} hr` : `${hours} hr ${mins} min`;
  }
  if (locale === 'ja') {
    if (hours === 0) return `${mins}分`;
    return mins === 0 ? `${hours}時間` : `${hours}時間${mins}分`;
  }
  if (hours === 0) return `${mins} 分鐘`;
  return mins === 0 ? `${hours} 小時` : `${hours} 小時 ${mins} 分鐘`;
}

/** 取得某月份的所有業務日期字串。 */
export function datesInMonth(year: number, month: number): string[] {
  const start = dayjs.utc(`${year}-${String(month).padStart(2, '0')}-01`);
  const count = start.daysInMonth();
  return Array.from({ length: count }, (_, i) => start.add(i, 'day').format('YYYY-MM-DD'));
}

/** 取得兩個業務日期之間（含頭尾）的所有日期字串。 */
export function datesBetween(from: string, to: string): string[] {
  const days = diffDays(from, to);
  if (days < 0) return [];
  return Array.from({ length: days + 1 }, (_, i) => addDays(from, i));
}
