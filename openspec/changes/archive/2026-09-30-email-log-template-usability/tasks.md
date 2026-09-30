## 1. 共用契約

- [x] 1.1 在 `packages/shared/src/schemas/settings.ts` 的 `EmailLogDetail` 新增表示可否重送的布林欄位，
      並在同檔的清單查詢參數型別加入 `template`；執行 `npm run build:shared` 與 `npm run typecheck`，
      確認三個 workspace 皆通過
- [x] 1.2 檢查 `listEmailLogsQuerySchema` 是否已涵蓋 `template` 的驗證（後端查詢已使用該參數），
      缺少時補上並加一個 zod schema 單元測試，驗證非列舉值會被拒絕

## 2. 後端

- [x] 2.1 把重送資格的判斷抽成一個可重用的純函式，輸入為模板與內容是否存在，輸出為布林值；
      新增單元測試覆蓋四種組合（機密／非機密 × 內容存在／不存在），並確認重送路由改用同一個函式後
      既有的整合測試仍通過
- [x] 2.2 `GET /api/mail/logs` 的每筆回應帶出該布林欄位。內容欄位仍 MUST NOT 出現在回應中——
      以整合測試斷言回應不含郵件內容欄位，且機密模板的紀錄其可重送值為 false
- [x] 2.3 新增整合測試：以 `template` 參數查詢時只回傳該模板的紀錄，且與 `status` 併用時兩個條件同時生效

## 3. 語系字典

- [x] 3.1 在 `apps/web/src/i18n/locales/zh-TW/admin.json` 與 `en/admin.json` **兩份**加入七個模板的
      顯示名稱，以及重送停用時的原因文案；執行 `npm test --workspace @ams/web`，
      確認 `consistency.test.ts` 通過
- [x] 3.2 新增單元測試：斷言 `EmailTemplate` 的**每一個**成員在兩份字典中都有對應的顯示名稱鍵。
      既有的一致性測試只比對兩份字典彼此，不會抓到「兩邊都漏掉同一個模板」——
      這是 design.md 風險段落指出的缺口
- [x] 3.3 對照 `EmailTemplate` 的七個成員逐一檢視文案，確認中文名稱不是代碼的直譯
      （例如 `account_credentials` 應為「新帳號密碼通知」而非「帳號憑證」）

## 4. 前端

- [x] 4.1 `apps/web/src/api/admin.ts` 的寄送紀錄列表查詢參數加入 `template`；
      以 typecheck 確認型別與 shared 契約一致
- [x] 4.2 模板欄改為顯示字典中的名稱，原始代碼放進 `title`；在瀏覽器以中文與英文各檢視一次，
      確認兩種語系都顯示對應語言的名稱且欄位不再出現代碼
- [x] 4.3 篩選列新增模板下拉選單，選項來自 `EmailTemplate`、文字來自同一組字典鍵，
      切換時重置頁碼；在瀏覽器驗證單獨篩選與「模板 + 狀態」組合篩選的結果符合預期
- [x] 4.4 重送按鈕改依回應的可否重送欄位決定停用與否，停用時以提示說明原因與替代做法；
      在瀏覽器驗證：失敗的一次性密碼紀錄顯示停用按鈕並看得到原因、失敗的簽核通知顯示可用按鈕、
      已成功寄出的紀錄不顯示按鈕

## 5. 端對端驗證

- [x] 5.1 以管理者帳號實際走一遍：以「失敗」與模板篩選，確認可重送的簽核通知顯示為可用按鈕、
      一次性密碼的失敗紀錄顯示為停用且說得出原因；中英文各檢視一次模板欄位。
      **重送的實際寄出改以整合測試涵蓋**（真實 Express + 真實 PostgreSQL + 可控傳輸層）：
      開發環境的 SMTP 已接正式 Gmail，在瀏覽器按下重送會從使用者帳號寄出真信，
      經確認後不在此執行
- [x] 5.2 執行 `npm run typecheck`、`npm run lint`、`npm run format:check`、`npm test` 與
      `npm run test:integration`，全部通過
- [x] 5.3 執行 `openspec validate --strict email-log-template-usability`，確認規格與實作一致後
      再交付審閱
