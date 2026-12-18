## 1. 共用型別與契約（packages/shared）

- [x] 1.1 新增外派列舉：錨點事件（arrival、address_change）、偏移單位（day、hour）、成員關係（self、spouse、child）、辦理單位（person、household）、期限性質（statutory、internal）、負責方（assignee、coordinator、external）、待辦狀態（六種存入狀態）、待辦動作（D6 的六種）、案件狀態（active、closed）；以及派駐地時區表 `MOBILITY_COUNTRY_TIMEZONES`（TW、JP、IN）（D5）。驗證：`npm run build:shared` 成功；單元測試確認時區表的每個值都能被 `Intl.DateTimeFormat` 接受
- [x] 1.2 新增外派 API 的 zod schema 與 DTO：建立案件、新增成員（`.strict()`）、登錄與修正事件（發生日 `YYYY-MM-DD`、時刻為 `HH:mm` 或空值（與班表的時刻格式一致）、涵蓋成員至少一位）、待辦動作（`block` 時原因必填）、總覽篩選、承辦權限（國家代碼限於時區表的鍵）。驗證：schema 單元測試涵蓋「新增成員附帶 `passportNo` 被拒絕」「卡關未填原因被拒絕」「時刻 24:00 被拒絕」「未知國家代碼被拒絕」
- [x] 1.3 新增錯誤代碼：查無手冊、手冊版本未生效、已有進行中案件、案件已結案、成員已有抵達事件、事件早於抵達、不得承辦自己的案件、待辦已結束、狀態轉換不合法、前置待辦未完成、缺少證明文件；`zh-TW`、`en`、`ja` 三份 `errors.json` 同步加上訊息，日文依 D7 術語表。驗證：`apps/web/src/i18n/locales/consistency.test.ts` 通過
- [x] 1.4 郵件模板列舉新增 `mobility_task_reminder` 與 `mobility_task_overdue`，三份語系字典補上這兩個模板在寄送紀錄中的顯示名稱。驗證：一致性測試通過；`npm run typecheck` 預期在郵件模板註冊表失敗，證明三語系模板的編譯期守門有效，由 5.1 修復

## 2. 資料庫

- [x] 2.1 依 D1 新增 Prisma model（手冊、版本、步驟範本、步驟相依、案件、成員、事件、事件成員、待辦、待辦相依、活動紀錄、證明文件、承辦權限），註解使用繁體中文；以 `npm run prisma:new -- add_mobility_core` 產生並套用。驗證：產生的 SQL 只有 `CREATE`，不含任何對既有資料表的 `ALTER` 或 `DROP`；`npm run prisma:generate` 成功
- [x] 2.2 手寫 migration `add_mobility_active_case_unique`，以 partial unique index 保證每位外派者最多一件進行中案件，以 `npm run prisma:deploy` 套用（見 design 的 Migration Plan）。驗證：整合測試直接寫入同一使用者的第二件進行中案件時違反唯一約束，結案後再建立則成功；`npm run test:integration` 的 globalSetup 能套用兩個 migration

## 3. 手冊（後端）

- [x] 3.1 新增 `js-yaml` 與 `@types/js-yaml` 為 api 的直接相依，版本對齊 lockfile；實作手冊檔案的解析（`JSON_SCHEMA`）與 zod 形狀驗證（D2）。驗證：單元測試確認 `effectiveFrom: 2027-01-01` 解析後仍是字串、`NO` 這類國家代碼不會變成布林值、未知欄位被拒絕
- [x] 3.2 實作手冊語意檢核的純函式，收集所有問題後一次回傳：步驟代碼重複、引用不存在、相依跨越錨點事件、相依成環（回報環上的代碼）、缺少語系的名稱或說明、法定期限缺法源、仍有 `needsReview`、派駐國不在時區表（D3）。驗證：單元測試逐一對應 `mobility-playbook` spec「手冊匯入」的每個情境，包含「多項錯誤一次列出」
- [x] 3.3 實作依日期選用版本的純函式。驗證：單元測試對應 spec「依日期選用版本」「生效日當天」「早於所有版本」三個情境
- [x] 3.4 實作匯入服務與指令 `npm run mobility:import -- <檔案…> [--yes]`：沿用 `handbook:import` 的目標確認流程，整份匯入在一個交易內並鎖住手冊列；同生效日的版本未被採用時整份取代，已被採用時拒絕（D3）。驗證：整合測試涵蓋「取代尚未採用的版本」「修改已採用的版本」，以及檢核失敗時資料庫完全不變；以一份含錯誤的檔案手動執行指令，終端機列出所有問題且不印出連線字串
- [x] 3.5 手冊唯讀 API：`GET /mobility/playbooks`、`GET /mobility/playbooks/:id/versions/:versionId`，回傳步驟、相依、三語系文字與「是否已被採用」。驗證：整合測試確認管理者與任一國承辦人可讀取、無承辦權限的一般使用者被拒絕並回傳權限不足

## 4. 案件（後端）

- [x] 4.1 實作 `mobility/host-time.ts`：`computeDueAt`，以及取某時間點在派駐地的日期；所有函式都要求明確的時區參數，不引用 `toBusinessDate`（D5）。驗證：單元測試對應 `mobility-case` spec「到期時間」的五個情境（日本 14 日、印度 24 小時、未記錄時刻、抵達前 60 天、遇假日不順延）
- [x] 4.2 實作 `mobility/permission.ts`（`coordinatorCountries`、`canView`、`canCoordinate`，D8）與承辦權限 API（列出、授予、收回，僅管理者），並在 `/auth/me` 加上 `mobilityCoordinatorCountries`。驗證：單元測試涵蓋自己的案件、他國案件、停用的承辦人；整合測試對應 spec「外派承辦權限的授予」三個情境，並確認授予後 `/auth/me` 立即反映
- [x] 4.3 案件與成員 API：建立案件（自動建立本人成員）、`PATCH` 結案／重新開啟／梯次、新增眷屬成員；已結案的案件拒絕所有變更。驗證：整合測試對應 spec「外派案件」與「案件成員」的所有情境
- [x] 4.4 實作待辦展開的純函式：輸入事件、涵蓋成員與版本的步驟，輸出待辦與前置邊（個人對個人、以戶對事件、前置步驟未產生待辦即視為滿足）。驗證：單元測試對應 spec「待辦的展開」兩個情境，以及 `mobility-playbook` spec「以戶辦理的步驟」
- [x] 4.5 事件登錄服務：交易內鎖住案件列、檢查抵達唯一與「早於抵達」、選用版本、展開待辦，住址變更時以「步驟代碼 × 成員」取代先前未結束的待辦並寫活動紀錄（D7）。外派者本人只能登錄住址變更。驗證：整合測試對應 spec「錨點事件」的前六個情境與「住址變更的取代」兩個情境
- [x] 4.6 事件修正：只有承辦人可以修正；未結束的待辦依新發生日重算到期時間，已完成與不適用的待辦與採用版本不變。驗證：整合測試對應 spec「延後抵達日」
- [x] 4.7 待辦動作 `POST /mobility/tasks/:id/actions`，依 D6 的轉換表與權限規則，每次轉換寫入活動紀錄。驗證：整合測試對應 spec「待辦狀態與處理」的八個情境，另加「已被取代的待辦拒絕任何動作」與「對未卡關的待辦解除卡關回傳狀態轉換不合法」
- [x] 4.8 證明文件：把 multer 設定從 `leave/attachment.routes.ts` 抽成共用工廠，新增 `POST /mobility/tasks/:id/evidence` 與 `GET /mobility/evidence/:id`，檔案存於 `UPLOAD_DIR/mobility/`，下載權限用 `canView`（D9）。驗證：整合測試對應 spec「證明文件」兩個情境；主管以同一個 id 打 `/attachments/:id` 也取不到檔案；既有的假單附件整合測試全數通過
- [x] 4.9 總覽與明細 API：`GET /mobility/cases`（一次 `GROUP BY` 聚合逾期、卡關、即將到期數量；依國家、狀態與三種旗標篩選；依最早到期排序）、`GET /mobility/cases/:id`（成員 × 事件時間軸、推導的等待中與逾期、活動紀錄）、`GET /mobility/my-case`。驗證：整合測試對應 spec「案件總覽與明細」三個情境與「案件存取權限」四個情境；以查詢計數確認總覽的查詢數不隨案件數增加
- [x] 4.10 `user-management` delta 的情境：外派承辦人可讀案件但讀不到出勤與假單；主管讀不到下屬的案件，但讀取該下屬出勤的權限不變。驗證：整合測試涵蓋 delta 新增的三個情境，既有的可視範圍整合測試全數通過

## 5. 通知

- [x] 5.1 三語系的 `mobility_task_reminder` 與 `mobility_task_overdue` 模板：列出多筆待辦，步驟名稱取手冊中收件者語系的文字，到期時間以派駐地時區呈現並附上時區標示；時區標示表的作法比照 `leave-type-names.ts`（D10）。驗證：`npm run typecheck` 通過（修復 1.4 的預期失敗）；模板單元測試對三語系渲染兩個模板，確認主旨與內文非空、沒有未替換的佔位符，且印度 22:30 的到期時間顯示為 22:30 而非台灣的 01:00；時區標示表與前端字典比對一致
- [x] 5.2 通知判定作業 `mobility/notify.job.ts`：以「已通知的到期時間」去重、依收件者合併、逾期收件者為該國在職承辦人（排除本人），沒有則改為在職管理者；新增環境變數 `MOBILITY_NOTIFY_CRON`（預設 `15 * * * *`），受 `SCHEDULER_ENABLED` 控制、以獨立的諮詢鎖防止並行，並在伺服器啟動時排程；另提供管理者的 `POST /mobility/notifications/run`（D10）。驗證：以 `RecordingMailer` 的整合測試對應 spec「期限通知」的六個情境，另加「該國沒有承辦人時通知管理者」與「同一收件者多筆待辦合併為一封」；`email-notification` delta 的「其他郵件維持台灣時區」由既有的簽核通知測試守住

## 6. 前端

- [x] 6.1 新增 `apps/web/src/api/mobility.ts` 與 `mobility` 命名空間字典（三語系）：國家名稱、時區標示、案件與待辦狀態、等待中與逾期、成員關係、負責方、期限性質、動作、頁面文字。日文外派術語先在本 change 的 design.md 補一張三語對照表，再依表翻譯。驗證：一致性測試通過；design.md 有外派術語表
- [x] 6.2 選單與路由：管理者或 `mobilityCoordinatorCountries` 非空時顯示外派後台；管理後台新增承辦權限頁（授予與收回）。驗證：以示範資料中非管理者的承辦人 `mob@demo.local` 登入可見選單、可建立案件，以沒有權限的主管登入既看不到選單，直接輸入網址也只顯示權限不足
- [x] 6.3 案件總覽頁：逾期、卡關、即將到期數量欄位與三種篩選、國家與狀態篩選、建立案件。驗證：以示範資料手動勾選「有逾期待辦」，只剩下有逾期的案件
- [x] 6.4 案件明細頁：成員 × 事件的時間軸，到期時間以派駐地時區顯示並標示時區（以日計只顯示日期），等待中與逾期的呈現，待辦動作（卡關時以對話框填寫原因），證明文件上傳與下載，登錄與修正事件、新增成員、結案與重新開啟，活動紀錄。驗證：手動在示範案件中走完「上傳證明 → 完成」「卡關 → 解除」「登錄第二次住址變更後看到已被取代的待辦」，錯誤情境顯示對應語系的錯誤訊息
- [x] 6.5 手冊檢視頁：手冊、版本與生效日、是否已採用，以及步驟清單（觸發事件、偏移、適用對象、辦理單位、期限性質、負責方、法源、證明、前置步驟），名稱與說明依介面語系。驗證：以日文介面開啟「台灣 → 日本」手冊，步驟名稱為日文

## 7. 手冊內容、示範資料與文件

- [x] 7.1 草擬「台灣 → 日本」與「台灣 → 印度」第一版手冊於 `apps/api/mobility-playbooks/`：步驟涵蓋抵達前、抵達、住址變更，附上法源與官方資料來源，每個法定步驟都標記 `needsReview: true`，以工作天計算的手續依 proposal 的假設改以內部期限保守表示並註明。驗證：執行 `npm run mobility:import` 被拒絕，且只因 `needsReview` 而被拒絕（證明其餘檢核都已通過）
- [x] 7.2 **審閱者**逐條查證 7.1 的法源、期限與適用對象，修正後移除 `needsReview`。此項由人完成，不可由實作者代為勾選。驗證：兩份檔案都不再有 `needsReview`，`npm run mobility:import` 匯入開發資料庫成功
- [x] 7.3 `db:seed:demo` 依 D12 匯入示範用手冊（內容標註為示範）並建立熊本攜眷與印度駐點兩件案件、新增非管理者的承辦人 `mob@demo.local` 並授予日本與印度的承辦權限；案件、事件與待辦一律走正式 service 建立。驗證：執行 `npm run db:seed:demo` 後，總覽中熊本案件同時有逾期、卡關與已被取代的待辦，印度案件有尚未到期的抵達前步驟；重跑 seed 不會產生重複案件
- [x] 7.4 更新 `CLAUDE.md`：外派模組的權限獨立於管理鏈、派駐地時區的時間規則（不得使用業務日期函式）、證明文件不走共用附件、手冊匯入指令與 `needsReview` 閘門，以及新的示範帳號用途；順手修正過時的「13 位使用者」。驗證：`grep -n "mobility\|外派" CLAUDE.md` 有對應段落，且不再出現「13 位使用者」

## 8. 端對端驗證

- [x] 8.1 全套檢查：`npm run typecheck`、`npm run lint`、`npm run format:check`、`npm test`、`npm run test:integration` 全數通過
- [x] 8.2 三語系巡檢：以 zh-TW、en、ja 依序瀏覽外派後台各頁與承辦權限頁，確認沒有未翻譯的鍵名，到期時間都有時區標示，固定寬度的欄位與按鈕不破版
- [x] 8.3 郵件實測：以 Mailpit 覆寫寄信設定另起一個 api（`MAIL_PROVIDER=smtp SMTP_HOST=localhost SMTP_PORT=1025 SMTP_SECURE=false SMTP_USER= SMTP_PASSWORD= API_PORT=4100`，避免經由本機 `.env` 的正式 SMTP 寄出），以 `POST /mobility/notifications/run` 觸發示範案件的提醒與逾期通知。確認日文收件者收到日文郵件、步驟名稱來自手冊、到期時間為派駐地時間並標示時區；寄送紀錄的模板欄位顯示翻譯後的名稱
