import type { MailPort, OutgoingMail } from './mail-port';

/**
 * 在背景寄送，不等待結果。
 *
 * 寄信是通知，不是交易的一部分。讓它決定使用者看到的回應速度是本末倒置——
 * 寄信管道一慢或不通，送單就會「看起來失敗」但其實已經成功，而那是最難察覺、
 * 也最會讓人重複送單的一種錯誤。
 *
 * 寄送的成敗照常由實作寫入寄送紀錄；管理者從那裡得知結果，而不是從送單的回應。
 *
 * **例外：管理者主動觸發的重送必須維持 `await`。** 那個操作的唯一目的就是得知
 * 「這一次寄出去了沒有」，不等待結果就沒有東西可以回報。
 */
export function dispatch(mailer: MailPort, mail: OutgoingMail): void {
  // 實作本身已吞下寄送失敗；這個 catch 防的是未來新增的實作漏接而讓
  // unhandled rejection 終止整個行程——背景寄送沒有呼叫端能接住它
  void mailer.send(mail).catch(() => undefined);
}
