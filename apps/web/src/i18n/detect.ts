import { FALLBACK_LOCALE, Locale, SUPPORTED_LOCALES } from '@ams/shared';

/**
 * 語系偵測。
 *
 * 優先順序：伺服端的使用者偏好 → 瀏覽器本機儲存 → 瀏覽器語言 → 系統預設。
 * 瀏覽器語言以前綴比對：zh-* 一律對應繁體中文，其餘不支援者對應英文。
 */

export const LOCALE_STORAGE_KEY = 'ams.locale';

export function isSupportedLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (SUPPORTED_LOCALES as readonly string[]).includes(value);
}

/** 由瀏覽器語言標籤推導語系。 */
export function localeFromBrowserLanguage(language: string | null | undefined): Locale {
  if (!language) return FALLBACK_LOCALE;
  const lower = language.toLowerCase();
  if (lower.startsWith('zh')) return Locale.ZH_TW;
  return Locale.EN;
}

export function readStoredLocale(storage: Pick<Storage, 'getItem'> | null): Locale | null {
  try {
    const value = storage?.getItem(LOCALE_STORAGE_KEY);
    return isSupportedLocale(value) ? value : null;
  } catch {
    return null;
  }
}

export function writeStoredLocale(storage: Pick<Storage, 'setItem'> | null, locale: Locale): void {
  try {
    storage?.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {
    // 私密視窗或封鎖儲存時忽略：語系仍可在本次工作階段內生效
  }
}

export interface DetectInput {
  userPreference: string | null | undefined;
  storage: Pick<Storage, 'getItem'> | null;
  browserLanguage: string | null | undefined;
  defaultLocale?: Locale;
}

export function detectLocale(input: DetectInput): Locale {
  if (isSupportedLocale(input.userPreference)) return input.userPreference;
  const stored = readStoredLocale(input.storage);
  if (stored) return stored;
  if (input.browserLanguage) return localeFromBrowserLanguage(input.browserLanguage);
  return input.defaultLocale ?? FALLBACK_LOCALE;
}
