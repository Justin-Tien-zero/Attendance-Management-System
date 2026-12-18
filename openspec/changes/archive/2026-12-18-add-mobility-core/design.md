## Context

動機見 proposal.md，行為見 `specs/mobility-playbook` 與 `specs/mobility-case`。這裡只記錄影響做法的現況：

- **時間工具固定為台灣時區。** `lib/datetime.ts` 的 `toBusinessDate()` 預設 `APP_TIMEZONE`（`Asia/Taipei`）。`addDays` / `diffDays` 只對日期字串運算、與時區無關，可以沿用；「取某時間點在某地的日期」與「某地某日結束之時」則必須明確帶入派駐地時區。
- **既有附件下載會放行主管。** `leave/attachment.routes.ts` 的下載端點把「上傳者的管理鏈上層」視為有權下載。若外派證明沿用 `attachments` 表，外派者上傳的護照影本就能被主管經由 `/attachments/:id` 取得，違反 spec「主管不得下載證明」。
- **可視範圍集中在 `users/visibility.service.ts`**，以管理鏈推導。外派案件的可視範圍與管理鏈無關，且必須主動排除管理鏈。
- **範圍權限已有前例**：`ShiftEditorDepartment`（使用者 × 部門）與 `shift/permission.ts`，以及 `/auth/me` 的 `canAssignShifts` 旗標決定選單。
- **匯入指令已有前例**：`handbook:import`（`handbook/import-cli.ts`）在本機執行、顯示目標資料庫並要求確認，支援 `--yes`。
- **排程已有前例**：`balance/maintenance.job.ts` 以 node-cron 排程、`SCHEDULER_ENABLED` 開關、`pg_try_advisory_xact_lock` 防止多副本並行。
- **郵件**：模板型別在 `mail/templates/types.ts`，三語系各實作完整的 `TemplateSet`，漏一個模板在編譯期失敗；寄送走背景 dispatch 並寫 `email_logs`（非機密模板保存 payload 以供重送）。
- **YAML 解析器**：`js-yaml` 已因 ESLint 存在於 lockfile，但不是 api 的直接相依。

## Goals / Non-Goals

**Goals:**

- 到期時間點在展開時算好並存下，下游（逾期判定、總覽篩選、通知）只比較時間點，不再需要理解偏移與時區。
- 外派的權限判定獨立於管理鏈，且「主管看不到」有整合測試守住，包括附件下載這條旁路。
- 手冊檢核是純函式，可以不碰資料庫做完整的單元測試。

**Non-Goals:**

- 不提供外派者入口的介面（後續變更）；本變更只提供它需要的 API。
- 不重構既有附件模組，只把上傳的共用設定抽出來共用。
- 不把提醒的提前天數做成管理者可調的系統設定（見 Open Questions）。

## Decisions

### D1：資料模型

```
mobility_playbooks ------< mobility_playbook_versions ------< mobility_step_templates
 (origin, host) 唯一          (playbook, effective_from) 唯一      (version, code) 唯一
                                     ^                               |
                                     | 採用                          +--< mobility_step_dependencies
                                     |
mobility_cases ------< mobility_case_events >------< mobility_case_event_members >---+
  |  assignee, host,        type, occurred_on,                                       |
  |  status, cohort         occurred_minute?, version                                |
  |                              |                                                   |
  +------< mobility_case_members <-------------------------------------------------+
  |          relation, name, user_id?(僅本人)
  |
  +------< mobility_tasks >---- step_template, event, member?(以戶為空)
              status, due_at, blocked_reason, completed_*,
              reminder_sent_for, overdue_notified_for
              |
              +--< mobility_task_dependencies (task -> 前置 task)
              +--< mobility_task_activities (操作者、前後狀態、原因、時間)
              +--< mobility_evidence (檔案中繼資料)

mobility_coordinator_countries (user_id, country_code) 複合主鍵
```

- **步驟的多語系文字存 JSON**（`texts: { "zh-TW": { title, description? }, en: …, ja: … }`）。手冊文字是內容而非列舉的顯示名稱，與假別的 `customName` 同類；鍵集合由匯入檢核以 `SUPPORTED_LOCALES` 保證。
  - 替代方案：子表 `(step_id, locale, title, description)`。否決：只會整批讀寫，子表多一次 join 卻沒有換到任何查詢能力。
- **任務的前置關係存成邊**（`mobility_task_dependencies`），在展開時一次寫入。
  - 替代方案：讀取時由步驟相依即時推導。否決：推導規則（個人對個人、以戶對事件、不適用即滿足）要在總覽、明細、完成檢核三處重複實作；存邊之後「等待中」就是一個 `EXISTS` 子查詢。
- **進行中案件唯一**以 partial unique index（`WHERE status = 'active'`）保證，Prisma schema 表達不了，於 migration 手寫 SQL。
- **證件號碼**：成員表只有 `relation`、`name`、`user_id`，不預留任何證號欄位；zod schema 以 `.strict()` 拒絕未知欄位。

### D2：手冊檔案用 YAML，以 `js-yaml` 的 JSON schema 解析

手冊放在 `apps/api/mobility-playbooks/<origin>-<host>/<effective_from>.yaml`，納入版控（法源與手續是公開資訊，版本歷史本身就是稽核紀錄）。解析後交給 zod 驗證形狀，再交給純函式檢核語意。

```yaml
origin: TW
host: JP
effectiveFrom: 2027-01-01
steps:
  - code: jp.residence.moving_in_notice
    anchor: arrival
    offset: { value: 14, unit: day }
    appliesTo: [self, spouse, child]
    scope: household
    deadline: statutory
    owner: assignee
    requiresEvidence: true
    legalBasis: 住民基本台帳法 第30条の46
    needsReview: true
    dependsOn: []
    texts:
      zh-TW: { title: 轉入申報, description: … }
      en: { title: Moving-in notification }
      ja: { title: 転入届 }
```

- 以 `load(text, { schema: JSON_SCHEMA })` 解析：預設 schema 會把 `2027-01-01` 轉成 `Date`，JSON schema 讓它保持字串，交給 zod 以 `YYYY-MM-DD` 驗證。
- 新增 `js-yaml` 與 `@types/js-yaml` 為 api 的直接相依，版本對齊 lockfile 中既有的那一份。
- 替代方案 A：JSON。否決：不能寫註解，多行說明要手動跳脫；審閱者要逐條對照法源，可讀性是這份檔案的主要需求。
- 替代方案 B：TypeScript 模組。否決：型別檢查很誘人，但手冊會由非工程師審閱，且內容修正不該需要重新建置與部署 api。
- 替代方案 C：`yaml`（eemeli/yaml）。否決：功能更完整但是全新的相依；這裡只需要讀，不需要保留註解回寫。

### D3：匯入指令與檢核

`npm run mobility:import -- <檔案…> [--yes]`，沿用 `handbook:import` 的確認流程（只顯示主機與資料庫名稱，不印連線字串）。

檢核分兩層：

1. `validatePlaybookFile(parsed) => PlaybookIssue[]`，純函式，涵蓋 spec 列出的所有語意檢核（環以 DFS 偵測，回報環上的步驟代碼）。**收集所有問題後一次回傳**，不在第一個錯誤就停。
2. 寫入時的檢核（需要資料庫）：同生效日的既有版本是否已被事件採用。整份匯入在一個交易中，以 `SELECT … FOR UPDATE` 鎖住該手冊列；未被採用的同日版本先刪除（級聯刪除步驟與相依）再寫入。

匯入只寫入狀態為 `published` 的版本。版本表保留 `status` 欄位，是給未來的編輯介面放草稿用；本變更不會產生其他值。

`needsReview: true` 是草擬內容與正式內容之間的閘門：初版手冊由開發者草擬，每個法定步驟都帶著這個標記，審閱者查證後逐條移除，檔案才匯入得進去。

### D4：事件採用的版本在建立時鎖定

事件列存 `playbook_version_id`。修正發生日只重算到期時間，不重選版本。

- 替代方案：修正發生日時重選版本，版本不同就取代全部未結束的待辦並重新展開。否決：已完成的待辦與新版本的同代碼步驟要如何對應沒有好答案，且「預計抵達日延後兩週」這種日常操作不應該觸發整批取代。代價見風險。

### D5：到期時間的計算集中在 `mobility/host-time.ts`

```
computeDueAt(event: { occurredOn, occurredMinute | null }, offset: { value, unit }, tz) => Date
  unit = day  -> tz 下 (occurredOn + value 日) 的 endOf('day')
  unit = hour -> tz 下 occurredOn 的 (occurredMinute ?? 0) 分 + value 小時
```

- 派駐地時區表 `MOBILITY_COUNTRY_TIMEZONES = { TW: 'Asia/Taipei', JP: 'Asia/Tokyo', IN: 'Asia/Kolkata' }` 放在 shared，前端呈現與後端計算共用；匯入檢核以它判定「已知時區的國家」。
- 事件的發生日存 `date`、時刻存「距當地午夜的分鐘數」，與班表的時刻表示法一致；它們是**派駐地的牆上時間**，不是台灣業務日期。
- 以日計的到期存為當地 23:59:59.999，讓「逾期 = 未結束且 now > due_at」對兩種單位一致。呈現時依步驟單位決定：以日計只顯示日期，以小時計顯示到分鐘。
- `host-time.ts` 不引用 `toBusinessDate`；所有函式都要求明確的時區參數，沒有預設值，避免日後被誤用成台灣時間。
- 替代方案：讀取時即時計算到期時間。否決：總覽要依到期時間篩選與排序，即時計算就無法在 SQL 完成。

### D6：狀態只存六種，「等待中」與「逾期」在讀取時推導

存入的狀態：`todo`、`in_progress`、`blocked`、`done`、`not_applicable`、`superseded`。

| 動作 | 允許的起始狀態 | 結果 | 誰可以 |
| --- | --- | --- | --- |
| start | todo | in_progress | 本人（負責方為本人）、承辦人 |
| complete | todo、in_progress | done | 同上；需前置滿足、需證明者需有證明 |
| block | todo、in_progress | blocked | 承辦人，必填原因 |
| unblock | blocked | todo | 承辦人 |
| not_applicable | todo、in_progress、blocked | not_applicable | 承辦人 |
| reopen | done、not_applicable | todo | 承辦人 |

其餘組合回傳待辦已結束（起始為 `superseded`）或狀態轉換不合法的錯誤代碼。`superseded` 只由系統在住址變更時寫入。

- 替代方案：把「等待中」也存成狀態。否決：前置待辦完成時要回頭更新所有後續待辦，前置被重新開啟時又要改回來；推導永遠正確，存的會漂移。
- 每次轉換寫一筆 `mobility_task_activities`，不用既有的 `audit_logs`：時間軸需要依案件與待辦查詢，`audit_logs` 以實體類型索引，且其 before/after JSON 不適合直接呈現。

### D7：展開與取代在單一交易內完成

登錄事件的交易內：

1. `SELECT … FOR UPDATE` 鎖住案件列，序列化同一案件的事件登錄（抵達唯一性、取代判定都依賴「目前已有的事件」）。
2. 檢查案件狀態、成員的抵達條件，依發生日選用版本。
3. 依 spec 的規則逐步驟產生待辦，計算 `due_at`，寫入前置邊。
4. 住址變更：找出同案件較早的住址變更事件中，未結束且 `(step.code, member_id)` 與新待辦相同的待辦（以戶者 `member_id` 皆為空），改為 `superseded` 並寫活動紀錄。比對用**步驟代碼**而非步驟 id，因為兩次住址變更可能採用不同版本。

### D8：權限獨立於管理鏈

新增 `mobility/permission.ts`：

```
coordinatorCountries(actor)  = admin ? 全部 : 在職 ? 授權列的國家 : 空
canView(actor, case)         = case.host ∈ coordinatorCountries(actor) || case.assigneeId === actor.id
canCoordinate(actor, case)   = case.host ∈ coordinatorCountries(actor) && case.assigneeId !== actor.id
```

`canCoordinate` 因 `assigneeId === actor.id` 而失敗時回傳「不得承辦自己的案件」的專用錯誤代碼，其他情形回傳權限不足。外派模組**完全不呼叫** `canAccessUser` / `getVisibleUserIds`，主管讀不到案件不需要特別排除，而是從來沒有被納入。

`/auth/me` 新增 `mobilityCoordinatorCountries: string[]`（管理者為所有已知國家），前端據此顯示外派後台的選單；伺服端仍逐次檢查。

- 替代方案：新增 `mobility_coordinator` 角色。否決：spec 規定只有兩種角色，且角色表達不出「只承辦日本」。

### D9：證明文件獨立成表與下載端點

新增 `mobility_evidence` 與 `GET /mobility/evidence/:id`，下載權限用 D8 的 `canView`。實體檔案存在 `UPLOAD_DIR/mobility/` 子目錄，沿用既有的大小與 MIME 限制；把 multer 設定從 `attachment.routes.ts` 抽成共用的工廠函式。

- 替代方案：沿用 `attachments` 表，在下載端點加一條「外派證明不放行主管」的例外。否決：例外要靠每個未來的附件端點都記得加，而獨立的表讓管理鏈根本沒有路徑可以碰到它。整合測試會直接以主管身分打 `/attachments/:id` 與 `/mobility/evidence/:id`，兩者都必須拒絕。
- 子目錄是為了未來的保存期限與自動刪除（非目標）可以只掃這一區。

### D10：通知以每小時的排程判定，以「已通知的到期時間」去重

`mobility/notify.job.ts`，排程 `MOBILITY_NOTIFY_CRON`（預設 `15 * * * *`），同樣受 `SCHEDULER_ENABLED` 控制並以獨立的諮詢鎖防並行。

- 去重欄位存**當時的 `due_at` 值**而非布林：`reminder_sent_for = due_at` 表示已對這個到期時間提醒過。事件修正改變 `due_at` 後兩者不再相等，自然重新進入判定，不需要在修正時記得清除旗標。
- 收件者分組後每人一封，模板為 `mobility_task_reminder` 與 `mobility_task_overdue`，兩者皆非機密模板，payload 保存以供重送。寄送紀錄的 `related_request_type` 留空：外派案件不是簽核單據，不納入 `RequestType` 的窮盡式分派。
- 標記與寄送：在交易中先寫去重欄位，提交後交給既有的背景 dispatch。寄送失敗會留在寄送紀錄、可重送，不會因此每小時重寄。
- 逾期通知的收件者：該國在職的承辦人，排除外派者本人；沒有則改為所有在職管理者（同樣排除本人）。
- 時區標示由郵件模板依國家代碼查表（如「日本時間」「India time」「インド時間」），作法與 `leave-type-names.ts` 相同，並以單元測試比對前端字典。
- 替代方案：每天一次。否決：以小時計的期限（印度 24 小時）每天判定一次會整天看不到。每小時的代價是 24 小時的期限最多晚一小時提醒，見風險。

### D11：API 與前端

API 掛在 `/mobility`：

- `GET /playbooks`、`GET /playbooks/:id/versions/:versionId`
- `GET /cases`（篩選：國家、狀態、`overdue`／`blocked`／`dueSoon`）、`POST /cases`、`GET /cases/:id`、`PATCH /cases/:id`（結案、重新開啟、梯次）
- `POST /cases/:id/members`、`POST /cases/:id/events`、`PATCH /cases/:id/events/:eventId`
- `POST /tasks/:id/actions`（`{ action, reason? }`，對應 D6 的表）
- `POST /tasks/:id/evidence`、`GET /evidence/:id`
- `GET /my-case`（外派者本人；後續入口使用，本變更即提供並測試）
- `GET /assignable-users`（管理者與承辦人）：建立案件時挑選外派者。`/users` 只開放給管理者，非管理者的承辦人因此無從挑人；這裡只回傳在職使用者的姓名、員編與部門，不含信箱等人事資料
- `GET /coordinators`、`PUT /coordinators/:userId/:country`、`DELETE /coordinators/:userId/:country`（管理者）
- `POST /notifications/run`（管理者）：立即執行一次通知判定，比照額度維護的手動觸發端點，供驗證與排程停用時使用

總覽的逾期、卡關、即將到期數量以一次 `GROUP BY case_id` 的聚合查詢取得，不逐案查詢。

前端新增 `apps/web/src/api/mobility.ts` 與頁面：案件總覽、案件明細（成員 × 事件的時間軸）、手冊檢視、承辦權限（放在管理後台）。文字放在新的 `mobility.json` 字典，三語系同步；國家名稱、時區標示、狀態、負責方等代碼的顯示名稱都在字典中。日文術語沿用 add-japanese-locale 的 D7 術語表，外派術語見 D13。

### D12：示範資料

`db:seed:demo` 匯入示範用的兩份手冊（檔案位於 seed 專用目錄，`needsReview` 已移除、內容標註為示範），並建立：

- 赴熊本的工程師攜配偶與一名子女：抵達在過去，部分完成、一筆逾期、一筆卡關、兩次住址變更（含已被取代的待辦）。
- 赴印度的駐點人員：抵達在未來，展示抵達前的步驟與 24 小時的 Form C。
- 新增非管理者的示範帳號 `mob@demo.local`（人資部外派專員），授予日本與印度的承辦權限。`hr@demo.local` 是管理者，本來就看得到所有國家，用它驗證不出承辦權限是否生效。

案件與待辦一律走正式 service 建立，與既有的待簽單據作法相同。

### D13：外派術語表

三語的翻譯以此表為準，`mobility.json`、`errors.json` 與郵件模板都依此用詞。日文沿用日本企業人事慣用的「海外赴任」語彙，而非直譯台灣的「外派」。

| 繁中 | English | 日本語 | 說明 |
|---|---|---|---|
| 外派 | Global mobility | 海外赴任 | |
| 外派者 | Assignee | 赴任者 | |
| 眷屬 | Dependant | 帯同家族 | |
| 本人／配偶／子女 | Assignee / Spouse / Child | 本人／配偶者／子 | 成員關係 |
| 外派承辦人 | Mobility coordinator | 海外赴任担当者 | 版面空間不足時簡稱「承辦人／Coordinator／担当者」 |
| 外派手冊 | Playbook | 手続きガイド | 「マニュアル」偏向操作手冊，不採用 |
| 版本、生效日 | Version, effective date | 版、適用開始日 | |
| 步驟 | Step | 手続き | 手冊中的定義 |
| 待辦 | Task | タスク | 步驟依案件展開後的實例 |
| 案件 | Case | 案件 | |
| 梯次 | Cohort | 赴任グループ | |
| 派出國、派駐國 | Home country, Host country | 派遣元国、赴任先国 | |
| 抵達 | Arrival | 到着 | |
| 住址變更 | Address change | 住所変更 | |
| 到期 | Due | 期限 | |
| 法定期限、內部期限 | Statutory, Internal | 法定期限、社内期限 | |
| 負責方：本人／承辦人／外部機構 | Owner: Assignee / Coordinator / External party | 担当：本人／担当者／外部機関 | |
| 辦理單位：每人／全戶 | Per person / Household | 個人ごと／世帯 | |
| 法源 | Legal basis | 根拠法令 | |
| 證明文件 | Evidence | 証明書類 | |
| 待處理／進行中／卡關／已完成／不適用／已被取代 | To do / In progress / Blocked / Done / Not applicable / Superseded | 未着手／対応中／保留／完了／対象外／置き換え済み | 待辦的六種存入狀態。「保留」取「因故暫停」之意，不用「ブロック」 |
| 等待中 | Waiting | 前提待ち | 讀取時推導：前置待辦未完成 |
| 逾期 | Overdue | 期限超過 | 讀取時推導 |
| 即將到期 | Due soon | 期限間近 | |
| 前置待辦 | Prerequisite | 前提タスク | |
| 進行中／已結案（案件） | Active / Closed | 進行中／クローズ | |
| 結案、重新開啟 | Close, Reopen | クローズ、再開 | |

## Risks / Trade-offs

- [手冊內容有誤，系統準時提醒一個錯的期限] → `needsReview` 閘門讓未查證的內容匯入不了；手冊檢視顯示法源，承辦人可逐條核對；proposal 已註明內容不構成法律意見。
- [修正抵達日跨越版本生效日時，事件仍用舊版] → 承辦人可在手冊檢視看到版本差異，以「不適用」處理多出的待辦；若常見再考慮「改用新版重新展開」的明確動作。
- [以小時計的期限最多晚一小時提醒] → 這類步驟（Form C）的負責方通常是房東或飯店，系統角色是提醒承辦人追蹤；排程頻率可經環境變數調高。
- [單一時區假設] → 時區表以國家為鍵，擴及多時區國家時改為案件層級的時區欄位，`computeDueAt` 已經收時區參數，不需改動。
- [前置相依過嚴，實務上順序可變通] → 承辦人可將前置待辦標記為不適用以解除；若頻繁發生，應回頭修正手冊的相依，而不是放寬檢核。
- [同一時間匯入手冊與登錄事件] → 匯入鎖住手冊列、事件登錄讀取版本，競態視窗極小且結果仍一致（事件採用的是當下已提交的版本）；不另加鎖。
- [通知標記先於寄送] → 寄送失敗不會自動重試，但會出現在寄送紀錄並可重送；反過來「寄送後才標記」在交易失敗時會重複寄信，對收件者更糟。

## Migration Plan

1. `npm run prisma:new -- add_mobility_core`：只新增資料表，不修改既有資料表，**沒有需要回填的既有資料**。`prisma:new` 產生後立即套用，事後修改已套用的 SQL 會造成 checksum 不符，因此進行中案件的 partial unique index 另以一個手寫的 migration（`add_mobility_active_case_unique`）加上，再以 `prisma:deploy` 套用。
2. 部署 api 與 web。新增的環境變數 `MOBILITY_NOTIFY_CRON` 有預設值，既有部署不需修改 `.env`。
3. 審閱者完成手冊查證後，以 `npm run mobility:import` 匯入兩份手冊。
4. 管理者授予承辦權限。

回滾：新功能沒有被任何既有路徑引用，回滾 api 與 web 即可；資料表可留存或以反向 SQL 刪除，不影響既有資料。

## Open Questions

- 到期前提醒的提前天數目前固定為 3 天。若各國手續的節奏差異大，可改為步驟層級的欄位或系統設定；兩者都不影響本變更的資料表與 API。
- 郵件與介面中時區標示的確切措辭（例如是否附上 UTC 偏移）可在實作字典時再定。
