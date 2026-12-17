import { FALLBACK_LOCALE, type Locale, type MobilityCountry } from '@ams/shared';
import { escapeHtml, link, type MobilityMailTask } from './types';

/**
 * 外派待辦郵件中的時區標示。
 *
 * 到期時間以派駐地時區呈現，必須在同一處標明是哪個時區，收件者才不會當成台灣時間。
 * 郵件在伺服端渲染拿不到前端字典，所以與 leave-type-names.ts 一樣另存一份；
 * 內容必須與前端 `locales/<語系>/mobility.json` 的 `timeZone` 完全一致，由單元測試比對。
 */
export const MOBILITY_TIMEZONE_LABELS: Record<Locale, Record<MobilityCountry, string>> = {
  'zh-TW': { TW: '台灣時間', JP: '日本時間', IN: '印度時間' },
  en: { TW: 'Taiwan time', JP: 'Japan time', IN: 'India time' },
  ja: { TW: '台湾時間', JP: '日本時間', IN: 'インド時間' },
};

/**
 * 步驟在郵件中的名稱：收件者語系 → 繁中 → 任一語系 → 步驟代碼。
 * 手冊匯入時已要求每種語系都有標題，後面的退路只是讓信件不缺欄位。
 */
export function mobilityStepTitle(task: MobilityMailTask, locale: Locale): string {
  return (
    task.titles[locale] ??
    task.titles[FALLBACK_LOCALE] ??
    Object.values(task.titles).find(Boolean) ??
    task.stepCode
  );
}

/** 到期時間附上派駐地時區標示，例如「2027-02-02 22:30（印度時間）」。 */
export function mobilityDue(task: MobilityMailTask, locale: Locale): string {
  const label = MOBILITY_TIMEZONE_LABELS[locale][task.hostCountry];
  return locale === 'en' ? `${task.due} (${label})` : `${task.due}（${label}）`;
}

/** 各語系組待辦清單時需要的字詞。 */
export interface MobilityListWords {
  /** 以戶辦理的待辦的對象，例如「王小明（全戶）」 */
  household: (assigneeName: string) => string;
  /** 「到期：」這類前綴 */
  duePrefix: string;
  separator: string;
}

/**
 * 待辦清單的純文字與 HTML 版本。HTML 每筆一段、標題連到案件明細；
 * 使用者輸入（成員姓名）與手冊文字一律轉義。
 */
export function mobilityTaskList(
  tasks: MobilityMailTask[],
  locale: Locale,
  words: MobilityListWords,
): { text: string[]; html: string[] } {
  const text: string[] = [];
  const html: string[] = [];
  for (const task of tasks) {
    const title = mobilityStepTitle(task, locale);
    const who = task.memberName ?? words.household(task.assigneeName);
    const due = `${words.duePrefix}${mobilityDue(task, locale)}`;
    text.push(`・${[title, who, due].join(words.separator)}\n  ${task.caseUrl}`);
    html.push(
      [link(task.caseUrl, title), escapeHtml(who), escapeHtml(due)].join(
        escapeHtml(words.separator),
      ),
    );
  }
  return { text, html };
}
