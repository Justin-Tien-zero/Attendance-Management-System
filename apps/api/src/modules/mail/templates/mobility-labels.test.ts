import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { SUPPORTED_LOCALES } from '@ams/shared';
import { describe, expect, it } from 'vitest';
import { renderTemplate } from './index';
import { MOBILITY_TIMEZONE_LABELS, mobilityStepTitle } from './mobility-labels';
import type { MobilityMailTask } from './types';

/** 前端字典中的時區標示。郵件與畫面必須用同一個名字稱呼同一個時區。 */
function webTimeZoneLabels(locale: string): Record<string, string> {
  const file = resolve(__dirname, '../../../../../web/src/i18n/locales', locale, 'mobility.json');
  return (JSON.parse(readFileSync(file, 'utf8')) as { timeZone: Record<string, string> }).timeZone;
}

const india: MobilityMailTask = {
  stepCode: 'in.frro',
  titles: { 'zh-TW': 'FRRO 登記', en: 'FRRO registration', ja: 'FRRO登録' },
  assigneeName: '王小明',
  memberName: '王太太',
  hostCountry: 'IN',
  due: '2027-02-02 22:30',
  caseUrl: 'http://localhost:3000/mobility/cases/1',
};

describe('外派待辦郵件', () => {
  it.each(SUPPORTED_LOCALES)('%s 的時區標示與前端字典完全一致', (locale) => {
    expect(MOBILITY_TIMEZONE_LABELS[locale]).toEqual(webTimeZoneLabels(locale));
  });

  // spec「外派待辦的到期時間」：不換算成台灣時間 2027-02-03 01:00
  it.each([
    ['zh-TW', '2027-02-02 22:30（印度時間）'],
    ['en', '2027-02-02 22:30 (India time)'],
    ['ja', '2027-02-02 22:30（インド時間）'],
  ] as const)('%s：到期時間以派駐地時區呈現並標示時區', (locale, expected) => {
    for (const template of ['mobility_task_reminder', 'mobility_task_overdue'] as const) {
      const { rendered } = renderTemplate(
        template,
        { recipientName: '王小明', tasks: [india] },
        locale,
        'zh-TW',
      );
      expect(rendered.text).toContain(expected);
      expect(rendered.html).toContain(expected);
      expect(rendered.text).not.toContain('2027-02-03');
    }
  });

  it.each([
    ['zh-TW', 'FRRO 登記'],
    ['en', 'FRRO registration'],
    ['ja', 'FRRO登録'],
  ] as const)('%s：步驟名稱取手冊中收件者語系的文字', (locale, title) => {
    const { rendered } = renderTemplate(
      'mobility_task_reminder',
      { recipientName: '王小明', tasks: [india] },
      locale,
      'zh-TW',
    );
    expect(rendered.text).toContain(title);
  });

  it('多筆待辦合併在同一封信中，主旨帶出筆數', () => {
    const { rendered } = renderTemplate(
      'mobility_task_overdue',
      { recipientName: '林承辦', tasks: [india, { ...india, memberName: null, stepCode: 'x' }] },
      'zh-TW',
      'zh-TW',
    );
    expect(rendered.subject).toBe('[外派逾期] 2 項手續已逾期');
    expect(rendered.text).toContain('王小明（全戶）');
    expect(rendered.text).toContain('王太太');
  });

  it('英文主旨依筆數使用單複數', () => {
    const one = renderTemplate(
      'mobility_task_reminder',
      { recipientName: 'A', tasks: [india] },
      'en',
      'en',
    );
    const two = renderTemplate(
      'mobility_task_reminder',
      { recipientName: 'A', tasks: [india, india] },
      'en',
      'en',
    );
    expect(one.rendered.subject).toBe('[Global mobility] 1 task is due soon');
    expect(two.rendered.subject).toBe('[Global mobility] 2 tasks are due soon');
  });

  it('成員姓名在 HTML 版本中被轉義', () => {
    const { rendered } = renderTemplate(
      'mobility_task_reminder',
      { recipientName: '王小明', tasks: [{ ...india, memberName: '<b>x</b>' }] },
      'zh-TW',
      'zh-TW',
    );
    expect(rendered.html).not.toContain('<b>x</b>');
    expect(rendered.html).toContain('&lt;b&gt;x&lt;/b&gt;');
  });

  it('步驟名稱缺少收件者語系時退回繁中，再退回步驟代碼', () => {
    expect(mobilityStepTitle({ ...india, titles: { 'zh-TW': 'FRRO 登記' } }, 'ja')).toBe(
      'FRRO 登記',
    );
    expect(mobilityStepTitle({ ...india, titles: {} }, 'en')).toBe('in.frro');
  });
});
