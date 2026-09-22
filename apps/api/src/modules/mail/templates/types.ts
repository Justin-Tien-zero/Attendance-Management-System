import type { EmailTemplate, Locale } from '@ams/shared';

/**
 * 郵件模板契約。
 *
 * 每個模板的資料形狀在此以型別宣告，兩種語系各自實作同一組模板。
 * TypeScript 會強制兩邊都實作完整的 TemplateSet，漏翻一個模板在編譯期就會失敗。
 */

export interface RenderedMail {
  subject: string;
  /** 純文字版本為必要：部分郵件客戶端不顯示 HTML */
  text: string;
  html: string;
}

/** 各模板所需的資料。 */
export interface TemplateData {
  account_credentials: {
    name: string;
    email: string;
    temporaryPassword: string;
    loginUrl: string;
  };
  password_reset: {
    name: string;
    resetUrl: string;
    expiresInHours: number;
  };
  approval_pending: {
    approverName: string;
    requesterName: string;
    requestKind: 'leave' | 'overtime';
    leaveTypeName: string | null;
    period: string;
    duration: string;
    requestUrl: string;
  };
  approval_approved: {
    requesterName: string;
    requestKind: 'leave' | 'overtime';
    leaveTypeName: string | null;
    period: string;
    duration: string;
    requestUrl: string;
  };
  approval_rejected: {
    requesterName: string;
    requestKind: 'leave' | 'overtime';
    leaveTypeName: string | null;
    period: string;
    approverName: string;
    comment: string;
    requestUrl: string;
  };
  deputy_invitation: {
    deputyName: string;
    requesterName: string;
    period: string;
    respondUrl: string;
  };
  deputy_response: {
    requesterName: string;
    deputyName: string;
    accepted: boolean;
    reason: string | null;
    requestUrl: string;
  };
}

export type TemplateRenderer<K extends EmailTemplate> = (data: TemplateData[K]) => RenderedMail;

/** 一種語系必須實作的完整模板集合。 */
export type TemplateSet = {
  [K in EmailTemplate]: TemplateRenderer<K>;
};

export type TemplateRegistry = Record<Locale, TemplateSet>;

/** 將純文字內容包裝為簡潔的 HTML。郵件客戶端對 CSS 支援有限，僅用最基本的標籤。 */
export function wrapHtml(title: string, paragraphs: string[]): string {
  const body = paragraphs
    .map((p) => `<p style="margin:0 0 12px;line-height:1.6">${p}</p>`)
    .join('\n');
  return [
    '<div style="font-family:system-ui,-apple-system,\'Segoe UI\',sans-serif;font-size:14px;color:#1f1f1f">',
    `<h2 style="font-size:18px;margin:0 0 16px">${escapeHtml(title)}</h2>`,
    body,
    '</div>',
  ].join('\n');
}

/** 轉義使用者輸入，避免注入到郵件的 HTML 版本。 */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** 產生 HTML 連結。 */
export function link(url: string, label: string): string {
  return `<a href="${escapeHtml(url)}">${escapeHtml(label)}</a>`;
}
