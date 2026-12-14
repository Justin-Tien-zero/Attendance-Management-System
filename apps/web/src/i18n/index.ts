import { FALLBACK_LOCALE, type Locale } from '@ams/shared';
import dayjs from 'dayjs';
import 'dayjs/locale/en';
import 'dayjs/locale/ja';
import 'dayjs/locale/zh-tw';
import timezone from 'dayjs/plugin/timezone';
import utc from 'dayjs/plugin/utc';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { detectLocale, writeStoredLocale } from './detect';
import { NAMESPACES, resources } from './locales';

dayjs.extend(utc);
dayjs.extend(timezone);

/** 公司時區。所有顯示時間一律以此時區呈現。 */
export const APP_TIMEZONE = 'Asia/Taipei';
dayjs.tz.setDefault(APP_TIMEZONE);

/** dayjs 的語系代碼與 i18next 不同，需對照。 */
const DAYJS_LOCALE: Record<Locale, string> = { 'zh-TW': 'zh-tw', en: 'en', ja: 'ja' };

const initialLocale = detectLocale({
  userPreference: null,
  storage: typeof window !== 'undefined' ? window.localStorage : null,
  browserLanguage: typeof navigator !== 'undefined' ? navigator.language : null,
  defaultLocale: FALLBACK_LOCALE,
});

void i18n.use(initReactI18next).init({
  resources,
  lng: initialLocale,
  fallbackLng: FALLBACK_LOCALE,
  ns: NAMESPACES,
  defaultNS: 'common',
  interpolation: { escapeValue: false },
  returnNull: false,
});
dayjs.locale(DAYJS_LOCALE[initialLocale]);
if (typeof document !== 'undefined') document.documentElement.lang = initialLocale;

/**
 * 切換語系：立即生效、寫入本機儲存、同步 dayjs。
 * 伺服端偏好的同步由呼叫端負責（需知道是否已登入）。
 */
export async function changeLocale(locale: Locale): Promise<void> {
  await i18n.changeLanguage(locale);
  dayjs.locale(DAYJS_LOCALE[locale]);
  writeStoredLocale(typeof window !== 'undefined' ? window.localStorage : null, locale);
  if (typeof document !== 'undefined') document.documentElement.lang = locale;
}

export function currentLocale(): Locale {
  return (i18n.language as Locale) ?? FALLBACK_LOCALE;
}

export default i18n;
