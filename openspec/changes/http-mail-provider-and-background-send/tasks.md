## 1. 環境變數契約

- [x] 1.1 `env.ts` 新增 `MAIL_PROVIDER`（`smtp` | `resend`，預設 `smtp`）、`RESEND_API_KEY`（選用）、
      `MAIL_TIMEOUT_MS`（預設 10000）。以 superRefine 做條件必填：`smtp` 時要求 `SMTP_HOST`、
      `MAIL_FROM_ADDRESS`；`resend` 時要求 `RESEND_API_KEY`、`MAIL_FROM_ADDRESS`。
      驗證：單元測試斷言「選 resend 但缺金鑰」會拋出且訊息含 `RESEND_API_KEY`；
      「選 smtp 但缺 SMTP_HOST」訊息含 `SMTP_HOST`；預設值情境維持現有行為
- [x] 1.2 `.env.example` 補上三個新變數與說明，標明開發環境維持 `MAIL_PROVIDER=smtp` 指向 Mailpit。
      驗證：`npm run typecheck` 通過，且 `.env.example` 的變數集合涵蓋 `env.ts` 的必填項

## 2. 寄信管道

- [x] 2.1 把模板渲染與寄送紀錄寫入抽成兩個管道共用的部分，確保「攜帶機密的模板不入庫」
      仍由單一份共用定義決定，MUST NOT 在新管道另寫一份。
      驗證：既有的 `mail.integration.test.ts` 不需修改即通過
- [x] 2.2 `SmtpMailer` 加上 `connectionTimeout` / `greetingTimeout` / `socketTimeout`，取自 `MAIL_TIMEOUT_MS`。
      驗證：單元測試斷言 transporter 以該值建立
- [x] 2.3 新增 `ResendMailer implements MailPort`，以 HTTP 呼叫寄信，逾時以 `AbortSignal.timeout()` 設定；
      失敗與逾時比照 SMTP 寫入寄送紀錄並吞下錯誤，MUST NOT 往上拋。
      驗證：單元測試以假的 fetch 斷言「成功 → 紀錄 sent」「非 2xx → 紀錄 failed 且含錯誤訊息」
      「逾時 → 紀錄 failed」三種情境
- [x] 2.4 新增工廠函式依 `MAIL_PROVIDER` 回傳對應實作，於 `server.ts` 組裝時使用。
      驗證：單元測試斷言兩種設定各自回傳正確的實作型別

## 3. 背景寄送

- [x] 3.1 新增 `dispatch(mailer, mail): void` 輔助函式，內部 `void send().catch()`，
      並以註解寫明「重送端點必須維持 await」這條分工。
      驗證：單元測試斷言 `dispatch` 同步返回，且底層 mailer 拋錯時不產生 unhandled rejection
- [x] 3.2 將 8 處呼叫端由 `await mailer.send(...)` 改為 `dispatch(mailer, ...)`：
      `approval/notify.service.ts`（3）、`deputy/deputy.routes.ts`（2）、
      `users/user.routes.ts`（2）、`auth/auth.routes.ts`（1）。
      **`mail/mail.routes.ts` 的重送端點維持 `await`**——該操作的目的就是回報本次成敗。
      驗證：全專案搜尋 `await mailer.send` 僅剩重送端點一處
- [x] 3.3 `user.routes.ts` 移除建立使用者後回讀 `email_logs` 的查詢，
      回應改為 `emailDelivery: { status: 'queued' }`。
      驗證：整合測試斷言回應的 `emailDelivery.status` 為 `queued` 且不含一次性密碼

## 4. 前端

- [x] 4.1 `api/users.ts` 的型別與 `UserFormModal.tsx` 配合新的 `emailDelivery` 值域，
      顯示「郵件已排入寄送，可至寄送紀錄查詢結果」，並提供前往寄送紀錄的入口。
      驗證：`npm run typecheck` 通過；瀏覽器實際新增一位使用者確認提示文字正確
- [x] 4.2 新增的顯示文字同時寫入 `zh-TW` 與 `en` 兩份字典。
      驗證：`npm test --workspace @ams/web` 的語系一致性測試通過

## 5. 測試調整

- [x] 5.1 逐一檢視 12 個涉及寄信的整合測試檔。`RecordingMailer.send()` 為同步 push，
      斷言 `mailer.sent` 的案例預期不受影響；斷言**資料庫 `email_logs` 列**的案例需改為
      等待該紀錄出現或改斷言假 mailer。**不可只改到編譯通過就收手**。
      驗證：`npm run test:integration` 全數通過，且連續執行兩次結果一致（排除競態）

## 6. 驗證

- [x] 6.1 執行 `npm run typecheck`、`npm run lint`、`npm run format:check`、`npm test`、
      `npm run test:integration`，全部通過
- [x] 6.2 本機以 `MAIL_PROVIDER=smtp` 啟動，確認 Mailpit 仍收得到信，開發環境行為未改變
- [x] 6.3 本機以生產映像驗證阻塞問題已解除：將 `SMTP_HOST` 指向一個不可達的位址，
      送出一張假單，確認**回應在一秒內返回且單據建立成功**，寄送紀錄稍後標示為失敗
- [x] 6.4 正式環境新增 `MAIL_PROVIDER=resend` 與 `RESEND_API_KEY` 後重新部署，
      新增一位使用者（收件者為 Resend 帳號已驗證的信箱），確認確實收到一次性密碼信
- [x] 6.5 執行 `openspec validate --strict http-mail-provider-and-background-send`
