import { ALL_ERROR_CODES, SUPPORTED_LOCALES, type EmailTemplate, type Locale } from '@ams/shared';
import { describe, expect, it } from 'vitest';
import { renderTemplate, resolveLocale, templates } from './index';
import type { TemplateData } from './types';

/** 每個模板的一組代表性資料。 */
const samples: { [K in EmailTemplate]: TemplateData[K] } = {
  account_credentials: {
    name: '王小明',
    email: 'ming@example.com',
    temporaryPassword: 'Ab3xYz9k',
    loginUrl: 'http://localhost:3000/login',
  },
  password_reset: {
    name: '王小明',
    resetUrl: 'http://localhost:3000/reset-password?token=abc',
    expiresInHours: 2,
  },
  approval_pending: {
    approverName: '林主管',
    requesterName: '王小明',
    requestKind: 'leave',
    leaveTypeName: '特休',
    period: '2026年03月02日 09:00 - 2026年03月06日 18:00',
    duration: '40 小時',
    requestUrl: 'http://localhost:3000/leaves/1',
  },
  approval_approved: {
    requesterName: '王小明',
    requestKind: 'leave',
    leaveTypeName: '特休',
    period: '2026年03月02日 09:00 - 2026年03月06日 18:00',
    duration: '40 小時',
    requestUrl: 'http://localhost:3000/leaves/1',
  },
  approval_rejected: {
    requesterName: '王小明',
    requestKind: 'overtime',
    leaveTypeName: null,
    period: '2026年03月02日 18:30 - 21:30',
    approverName: '林主管',
    comment: '請改以補休安排',
    requestUrl: 'http://localhost:3000/overtimes/1',
  },
  deputy_invitation: {
    deputyName: '陳同事',
    requesterName: '王小明',
    period: '2026年03月02日 - 2026年03月06日',
    respondUrl: 'http://localhost:3000/deputies/1',
  },
  deputy_response: {
    requesterName: '王小明',
    deputyName: '陳同事',
    accepted: false,
    reason: '當天我也請假',
    requestUrl: 'http://localhost:3000/leaves/1',
  },
  mobility_task_reminder: {
    recipientName: '王小明',
    tasks: [
      {
        stepCode: 'in.frro',
        titles: { 'zh-TW': 'FRRO 登記', en: 'FRRO registration', ja: 'FRRO登録' },
        assigneeName: '王小明',
        memberName: '王小明',
        hostCountry: 'IN',
        due: '2027-02-02 22:30',
        caseUrl: 'http://localhost:3000/mobility/cases/1',
      },
      {
        stepCode: 'jp.moving_in',
        titles: { 'zh-TW': '轉入申報', en: 'Moving-in notification', ja: '転入届' },
        assigneeName: '王小明',
        memberName: null,
        hostCountry: 'JP',
        due: '2027-02-14',
        caseUrl: 'http://localhost:3000/mobility/cases/1',
      },
    ],
  },
  mobility_task_overdue: {
    recipientName: '林承辦',
    tasks: [
      {
        stepCode: 'in.form_c',
        titles: { 'zh-TW': 'Form C 申報', en: 'Form C filing', ja: 'Form C届出' },
        assigneeName: '王小明',
        memberName: null,
        hostCountry: 'IN',
        due: '2027-02-02 22:30',
        caseUrl: 'http://localhost:3000/mobility/cases/1',
      },
    ],
  },
};

const allTemplates = Object.keys(samples) as EmailTemplate[];

describe('郵件模板', () => {
  it('每種支援語系都實作了完整的模板集合', () => {
    for (const locale of SUPPORTED_LOCALES) {
      expect(Object.keys(templates[locale]).sort()).toEqual([...allTemplates].sort());
    }
  });

  it.each(allTemplates)('%s 在每種語系皆產出主旨、純文字與 HTML', (template) => {
    for (const locale of SUPPORTED_LOCALES) {
      const { rendered } = renderTemplate(template, samples[template], locale, 'zh-TW');
      expect(rendered.subject.length).toBeGreaterThan(0);
      expect(rendered.text.length).toBeGreaterThan(0);
      expect(rendered.html.length).toBeGreaterThan(0);
      // 模板字串若漏寫反引號，${...} 會原樣留在信裡
      for (const part of [rendered.subject, rendered.text, rendered.html]) {
        expect(part).not.toContain('${');
        expect(part).not.toContain('undefined');
      }
    }
  });

  it.each(allTemplates)('%s 的各語系版本主旨互不相同', (template) => {
    const subjects = SUPPORTED_LOCALES.map(
      (locale) => renderTemplate(template, samples[template], locale, 'zh-TW').rendered.subject,
    );
    expect(new Set(subjects).size).toBe(SUPPORTED_LOCALES.length);
  });

  it.each(allTemplates)('%s 的日文版本含有假名（確為日文而非中文）', (template) => {
    const { rendered } = renderTemplate(template, samples[template], 'ja', 'zh-TW');
    expect(/[぀-ヿ]/.test(rendered.subject)).toBe(true);
    expect(/[぀-ヿ]/.test(rendered.text)).toBe(true);
  });

  it('日文版本的主旨為日文', () => {
    const { rendered } = renderTemplate('password_reset', samples.password_reset, 'ja', 'zh-TW');
    expect(rendered.subject).toBe('パスワードの再設定');
  });

  // 動詞與「ました」組字時曾漏掉「し」，寫成「辞退ました」
  it.each([
    [true, '陳同事さんが代行を承諾しました'],
    [false, '陳同事さんが代行を辞退しました'],
  ])('日文代理回覆的主旨文法正確（accepted=%s）', (accepted, subject) => {
    const data = { ...samples.deputy_response, accepted };
    const { rendered } = renderTemplate('deputy_response', data, 'ja', 'zh-TW');
    expect(rendered.subject).toBe('[代行回答] ' + subject);
    expect(rendered.text).toContain('今回の代行を' + (accepted ? '承諾' : '辞退') + 'しました。');
  });

  it('英文版本不含中文字元（使用者輸入的欄位除外）', () => {
    const { rendered } = renderTemplate('password_reset', samples.password_reset, 'en', 'zh-TW');
    expect(/[\u4e00-\u9fff]/.test(rendered.subject)).toBe(false);
    expect(rendered.subject).toBe('Reset your password');
    // 內文含收件者姓名（使用者資料），只檢查模板自身的文字
    expect(rendered.text).toContain('We received a request to reset your password');
  });

  it('中文版本的主旨為中文', () => {
    const { rendered } = renderTemplate('password_reset', samples.password_reset, 'zh-TW', 'zh-TW');
    expect(rendered.subject).toBe('重設您的密碼');
  });

  it('依收件者語系選擇模板', () => {
    expect(resolveLocale('en', 'zh-TW')).toBe('en');
    expect(resolveLocale('zh-TW', 'en')).toBe('zh-TW');
    expect(resolveLocale('ja', 'zh-TW')).toBe('ja');
  });

  it('收件者無語系偏好時套用系統預設語系', () => {
    expect(resolveLocale(null, 'en')).toBe('en');
    expect(resolveLocale(null, 'zh-TW')).toBe('zh-TW');
    expect(resolveLocale(null, 'ja')).toBe('ja');
  });

  it('預設語系不受支援時退回繁體中文', () => {
    expect(resolveLocale(null, 'ko' as Locale)).toBe('zh-TW');
  });

  it('使用者輸入的內容在 HTML 版本中被轉義', () => {
    const { rendered } = renderTemplate(
      'approval_rejected',
      { ...samples.approval_rejected, comment: '<script>alert(1)</script>' },
      'zh-TW',
      'zh-TW',
    );
    expect(rendered.html).not.toContain('<script>');
    expect(rendered.html).toContain('&lt;script&gt;');
  });

  it('一次性密碼出現在信件內文中（這是唯一應該出現的地方）', () => {
    const { rendered } = renderTemplate(
      'account_credentials',
      samples.account_credentials,
      'zh-TW',
      'zh-TW',
    );
    expect(rendered.text).toContain('Ab3xYz9k');
  });

  it('模板代碼與共用套件的錯誤代碼互不衝突', () => {
    for (const template of allTemplates) {
      expect(ALL_ERROR_CODES).not.toContain(template as never);
    }
  });
});
