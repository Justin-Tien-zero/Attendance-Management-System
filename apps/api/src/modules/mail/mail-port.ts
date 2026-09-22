import type { EmailTemplate, Locale } from '@ams/shared';

/**
 * 寄信管道的介面。
 *
 * 業務模組只依賴這個介面，不直接碰 SMTP：讓寄信的實作（模板選擇、
 * 寄送紀錄、失敗處理）能獨立演進，也讓測試能注入假的實作來斷言
 * 「這個流程應該寄出哪一封信」而不真的送出郵件。
 */

export interface OutgoingMail {
  /** 收件者信箱 */
  to: string;
  /** 收件者的語系偏好。決定使用哪一種語言的模板；null 時套用系統預設語系 */
  locale: Locale | null;
  template: EmailTemplate;
  /** 代入模板的資料 */
  data: Record<string, unknown>;
  /** 關聯單據，供寄送紀錄查詢 */
  relatedRequestType?: string;
  relatedRequestId?: string;
}

export interface MailPort {
  /**
   * 寄出一封郵件。
   *
   * 實作必須自行吞下寄送失敗並記錄，絕不可讓失敗往上拋而回滾業務交易：
   * 使用者建立成功但通知寄送失敗時，使用者仍應保留。
   */
  send(mail: OutgoingMail): Promise<void>;
}
