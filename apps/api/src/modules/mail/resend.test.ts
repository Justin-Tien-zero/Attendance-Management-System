import { EmailTemplate } from '@ams/shared';
import { describe, expect, it } from 'vitest';
import { canResendLog, carriesSecret } from './mailer';

describe('重送資格', () => {
  it('攜帶機密的模板不保存內容，一律不可重送', () => {
    expect(carriesSecret(EmailTemplate.ACCOUNT_CREDENTIALS)).toBe(true);
    expect(carriesSecret(EmailTemplate.PASSWORD_RESET)).toBe(true);
    expect(carriesSecret(EmailTemplate.APPROVAL_PENDING)).toBe(false);
  });

  it('四種組合：只有「非機密且內容仍在」可重送', () => {
    const secret = EmailTemplate.ACCOUNT_CREDENTIALS;
    const plain = EmailTemplate.APPROVAL_PENDING;

    expect(canResendLog({ template: plain, hasPayload: true })).toBe(true);
    expect(canResendLog({ template: plain, hasPayload: false })).toBe(false);
    expect(canResendLog({ template: secret, hasPayload: true })).toBe(false);
    expect(canResendLog({ template: secret, hasPayload: false })).toBe(false);
  });

  it('內容已不存在時不可重送，即使模板本身不攜帶機密', () => {
    // 這是前端無法自行推導的那個條件：清單刻意不回傳郵件內容
    expect(canResendLog({ template: EmailTemplate.DEPUTY_INVITATION, hasPayload: false })).toBe(
      false,
    );
  });
});
