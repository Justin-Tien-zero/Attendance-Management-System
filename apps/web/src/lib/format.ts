import dayjs from 'dayjs';
import type { TFunction } from 'i18next';
import { APP_TIMEZONE } from '../i18n';

/** 顯示用的日期時間格式化。一律以公司時區呈現。 */
export const fmtDateTime = (iso: string | Date | null | undefined): string =>
  iso ? dayjs(iso).tz(APP_TIMEZONE).format('YYYY-MM-DD HH:mm') : '';

export const fmtDate = (iso: string | Date | null | undefined): string =>
  iso ? dayjs(iso).tz(APP_TIMEZONE).format('YYYY-MM-DD') : '';

export const fmtTime = (iso: string | Date | null | undefined): string =>
  iso ? dayjs(iso).tz(APP_TIMEZONE).format('HH:mm') : '';

/** 分鐘 → 「N 小時 M 分」。 */
export function fmtMinutes(t: TFunction, minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined) return '';
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  if (hours === 0) return t('common:unit.minutes', { count: mins });
  if (mins === 0) return t('common:unit.hours', { count: hours });
  return t('common:unit.hoursMinutes', { hours, minutes: mins });
}

/** 分鐘 → 天（依單日應出勤分鐘數）。 */
export function minutesToDays(minutes: number, dailyMinutes = 480): number {
  return Math.round((minutes / dailyMinutes) * 100) / 100;
}

/** 假別代碼 → 顯示名稱。自訂假別以 customName 顯示（使用者資料，不翻譯）。 */
export function leaveTypeLabel(t: TFunction, code: string, customName?: string | null): string {
  if (customName) return customName;
  return t('leave:type.' + code, { defaultValue: code });
}
