## Why

正式環境（Railway Hobby）**無法寄出任何郵件**，而且寄信失敗還會讓使用者以為操作失敗。

兩個獨立的缺陷疊在一起：

1. **SMTP 在部署平台上不可用。** Railway 的 Free／Trial／Hobby 方案封鎖對外 SMTP 埠（25／465／587）以防濫發，且預設關閉對外 IPv6。寄送紀錄同時出現兩種錯誤——`ENETUNREACH 2607:f8b0:...:587`（走 IPv6，無路由）與 `Connection timeout`（退回 IPv4，撞上埠封鎖）。這不是設定錯誤，換任何 SMTP 主機都一樣不通。現行規格要求「正式環境 SHALL 僅需變更環境變數即可切換至真實 SMTP 服務」，在這類平台上無法成立。

2. **寄信阻塞請求。** 全專案 9 處 `await mailer.send(...)` 位於請求處理流程中（送單、每一關簽核、指定代理人、新增使用者、忘記密碼）。nodemailer 預設連線逾時 120 秒，而前端 axios 逾時 30 秒，因此寄信不通時**前端先放棄並顯示「無法連接到伺服器」，但後端其實已經成功**。資料正確、畫面說失敗，是最糟的一種失敗樣態。第二點即使寄信管道修好仍然存在：第三方服務一慢，送單就跟著看起來壞掉。

## What Changes

- **寄信管道改為可插拔。** 新增以 HTTP API 寄信的供應商實作（Resend），與既有的 SMTP 實作並存，由環境變數決定採用哪一種。開發環境維持 Mailpit SMTP 不變。
- **寄信改為背景進行。** 業務流程不再等待郵件送達即可回應。寄送成敗照常寫入寄送紀錄，失敗仍不影響已提交的業務交易。
- **寄信加上連線逾時。** 不再沿用 nodemailer 的 120 秒預設值，避免單一封信長時間佔住連線。
- **BREAKING：新增使用者的回應不再帶同步的寄送結果。** 現行 `POST /api/users` 回應含 `emailDelivery: { status, errorMessage }`，由前端即時顯示寄送成敗。改為背景寄送後，回應產生時寄送尚未完成，該欄位無法如實回答。改為告知郵件已排入寄送，並引導至寄送紀錄查詢結果；重新寄送的既有機制不變。前端 `UserFormModal` 需同步調整。

## Capabilities

### New Capabilities

無。本次不引入新能力，只改變既有兩項能力的要求。

### Modified Capabilities

- `email-notification`：「寄信管道設定」由「SHALL 透過環境變數設定 SMTP 連線」放寬為「SHALL 支援多種寄信管道，由環境變數選定」，以涵蓋 HTTP API 供應商；「寄送結果記錄與重試」補上背景寄送與逾時的要求，明確寄信 MUST NOT 阻塞觸發它的業務操作。
- `user-management`：「新增使用者」中「將寄送失敗回報給管理者」改為「告知郵件已排入寄送，寄送結果由寄送紀錄承擔」。

## Impact

**後端**

- `apps/api/src/modules/mail/` — 新增 HTTP API 供應商實作與供應商選擇邏輯；`SmtpMailer` 加上逾時設定
- `apps/api/src/config/env.ts` — 新增供應商選擇與 API 金鑰的環境變數；SMTP 相關變數在改用 HTTP 供應商時不再必填
- 9 處 `await mailer.send(...)` 的呼叫端：`approval/notify.service.ts`（3）、`deputy/deputy.routes.ts`（2）、`users/user.routes.ts`（2）、`auth/auth.routes.ts`（1）、`mail/mail.routes.ts`（1，重送端點維持同步以便回報結果）
- `apps/api/src/modules/users/user.routes.ts` — 移除建立後回讀寄送紀錄的查詢與 `emailDelivery` 欄位

**前端**

- `apps/web/src/api/users.ts`、`apps/web/src/pages/admin/UserFormModal.tsx` — 配合回應欄位調整
- 兩份語系字典新增「已排入寄送」相關文字

**部署與文件**

- `.env.example`、`README`／`CLAUDE.md` 的環境變數說明
- Railway 環境變數需新增 API 金鑰

**測試**

- 整合測試中斷言 `emailDelivery` 與「寄信後立即可見寄送紀錄」的案例需改為對背景寄送的斷言
- 新增供應商選擇與逾時的單元測試

## Assumptions

- 採用 **Resend** 作為 HTTP API 供應商（Railway 官方建議）。其免費額度約 3,000 封／月。
- **Resend 未驗證自有網域前，只能寄給帳號擁有者的註冊信箱**，寄給其他收件者會回傳 403 並載明原因。本專案目前沒有自有網域，因此上線初期「新增使用者寄送一次性密碼給任意信箱」仍會失敗——這是供應商的帳號限制，不是本次變更的缺陷，且失敗會明確出現在寄送紀錄中。取得網域並完成 DNS 驗證後，僅需更換 `MAIL_FROM_ADDRESS` 即解除，程式碼不需變動。
- 既有的寄件信箱為 `@gmail.com`。免費網域無法完成網域驗證，因此無論採用哪一家供應商，要達到完整可用都必須改用自有網域的寄件位址。
- 背景寄送不引入持久化佇列。行程在寄送完成前結束時該封信會遺失，由既有的「管理者手動重送」機制承擔。對本系統的量體而言，為此導入佇列與額外基礎設施並不划算。

## Non-goals

- 不實作自動重試與退避策略；失敗仍由管理者在寄送紀錄手動重送。
- 不引入訊息佇列、背景工作程序或任何額外的基礎設施。
- 不更動郵件模板、語系選擇邏輯、寄送紀錄的欄位結構，以及「攜帶機密的模板不得重送」的既有規則。
- 不處理自有網域的購買與 DNS 驗證。
- 不改變開發環境的寄信行為：Mailpit 仍是開發環境的收信匣。
