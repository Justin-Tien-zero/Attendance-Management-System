## Why

寄送紀錄頁的「模板」欄位直接印出資料庫的原始代碼（`account_credentials`、`approval_pending`…），
與本專案「資料庫只存代碼、顯示名稱由前端字典產生」的既有慣例不一致——其他欄位（狀態、假別、
單據類型）都有翻譯，只有這一欄沒有。

更實際的問題是這個欄位承載的判斷無法被使用：模板決定一封失敗的郵件該怎麼處理（失敗的一次性密碼信
代表新人完全無法登入且**不能重送**，失敗的簽核通知只需按重送），但頁面既不能依模板篩選（後端
`GET /api/mail/logs` 早已支援 `template` 參數，只缺前端 UI），重送按鈕也只看寄送狀態、不看模板——
攜帶機密的郵件仍會顯示可按的重送按鈕，管理者按下去才被伺服器以
`CREDENTIALS_RESEND_NOT_APPLICABLE` 擋掉。規則在伺服端是對的，介面沒有預先反映。

## What Changes

- 寄送紀錄的模板欄改顯示經語系字典翻譯的名稱；原始代碼保留在 `title` 提示中，供工程人員比對程式與日誌。
  七個代碼（`account_credentials`、`password_reset`、`approval_pending`、`approval_approved`、
  `approval_rejected`、`deputy_invitation`、`deputy_response`）在 zh-TW 與 en 兩份字典都要有顯示名稱。
- 寄送紀錄頁新增「模板」篩選器，與既有的收件者、狀態篩選並存且可組合。後端查詢參數已存在，本次只補前端。
- 重送的可用性改為反映伺服端實際的重送資格：不可重送的失敗紀錄，其重送按鈕顯示為**停用**並說明原因與
  替代做法，不隱藏。伺服端既有的阻擋維持不變，介面不取代它。
  為此，寄送紀錄的查詢回應新增一個表示「可否重送」的布林欄位（additive，不影響既有欄位）。
  伺服端的重送資格有兩個條件（攜帶機密、或內容已不存在），而清單刻意不回傳郵件內容，
  前端無法自行推導出第二個條件——詳見 design.md 的決策一。
- 補寫既有但未入規格的行為：攜帶機密的郵件不保存內容因而無法重送。這個行為已實作於
  `mailer.ts` 的 `carriesSecret()` 與重送路由，但 `email-notification` 的規格目前完全沒有提到。

非破壞性變更：不新增與移除任何 API 欄位、資料表欄位或錯誤代碼，既有資料不需遷移。

## Capabilities

### New Capabilities

無。本次全部落在既有的 `email-notification`。

### Modified Capabilities

- `email-notification`：修改「寄送結果記錄與重試」，補上攜帶機密的郵件無法重送這項既有但未入規格的
  行為；新增「寄送紀錄的檢視」需求，涵蓋模板名稱的顯示、依模板篩選，以及重送可用性在介面上的呈現。

`i18n` 不列為 Modified Capability：既有需求「所有面向使用者的文字 SHALL 由前端依代碼查詢語系字典後
產生」與「兩種語系的字典 MUST 具有完全相同的鍵集合」已經涵蓋本次要做的事，新增七組鍵是履行既有需求，
不是改變需求。

## Impact

程式：

- `apps/web/src/pages/admin/EmailLogsPage.tsx` — 模板欄的 render、新增模板篩選器、重送按鈕的停用判斷
- `apps/web/src/i18n/locales/{zh-TW,en}/admin.json` — 七個模板顯示名稱與停用原因文案（兩份都要，
  否則 `consistency.test.ts` 失敗）
- `packages/shared/src/schemas/settings.ts` — `EmailLogDetail` 新增可否重送的布林欄位；
  列表查詢參數型別加入 `template`
- `apps/api/src/modules/mail/mail.routes.ts` — 列表回應逐筆帶出重送資格（沿用既有的
  `carriesSecret()` 與內容是否存在的判斷，不新增第二套規則）
- `apps/web/src/api/admin.ts` — 列表查詢參數加入 `template`

不受影響：資料庫 schema 與既有 migration、寄信本身的行為、重送端點的請求與回應契約、
`EmailTemplate` 列舉的成員。`GET /api/mail/logs` 的回應為新增欄位，既有欄位與語意不變。

## Non-goals

- 不改變哪些郵件攜帶機密的判定，也不改變「攜帶機密者不保存 payload」的既有決定。
- 不在寄送紀錄頁提供「重新產生一次性密碼」的入口；那屬於使用者管理的動線，本次只以文案指引管理者前往。
- 不顯示郵件正文或預覽。寄送紀錄「MUST NOT 包含密碼或權杖內容」的既有約束維持不變。
- 不調整寄送紀錄的保留期限、分頁大小或排序。

## Assumptions

- 模板清單維持現有七種；新增第八種模板時必須同時補上兩份字典的顯示名稱，此約束寫入規格。
- 管理者是這一頁的唯一使用者（路由已要求 admin 角色），因此顯示名稱以維運者看得懂為準，
  用語可比一般使用者介面更貼近系統概念。
- 重送資格的判定維持只在伺服端一處，介面只是呈現它的結果；若讓前端自行維護一份「哪些模板攜帶機密」，
  日後新增模板時兩邊會漂移，介面會與伺服端的阻擋不一致。
