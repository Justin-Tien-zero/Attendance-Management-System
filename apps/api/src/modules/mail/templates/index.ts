import { FALLBACK_LOCALE, type EmailTemplate, type Locale } from '@ams/shared';
import { en } from './en';
import { ja } from './ja';
import type { RenderedMail, TemplateData, TemplateRegistry } from './types';
import { zhTW } from './zh-TW';

/**
 * 模板註冊表。
 *
 * TemplateRegistry 要求每種語系都實作完整的 TemplateSet：
 * 漏掉任何一個模板都會在編譯期失敗，不會等到寄信時才發現。
 */
export const templates: TemplateRegistry = {
  'zh-TW': zhTW,
  en,
  ja,
};

/**
 * 決定實際採用的語系。
 *
 * 收件者尚無語系偏好時（例如剛建立的使用者）套用系統預設語系；
 * 預設語系本身若不在支援清單中，退回繁體中文。
 */
export function resolveLocale(recipientLocale: Locale | null, defaultLocale: Locale): Locale {
  if (recipientLocale && recipientLocale in templates) return recipientLocale;
  if (defaultLocale in templates) return defaultLocale;
  return FALLBACK_LOCALE;
}

/** 依收件者語系選擇模板並渲染。 */
export function renderTemplate<K extends EmailTemplate>(
  template: K,
  data: TemplateData[K],
  recipientLocale: Locale | null,
  defaultLocale: Locale,
): { rendered: RenderedMail; locale: Locale } {
  const locale = resolveLocale(recipientLocale, defaultLocale);
  const renderer = templates[locale][template];
  return { rendered: renderer(data), locale };
}

export type { RenderedMail, TemplateData } from './types';
