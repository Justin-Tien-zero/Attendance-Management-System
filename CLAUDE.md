# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

出缺勤管理系統（Attendance Management System）。npm workspaces monorepo，TypeScript 全棧。
**程式碼註解、commit 訊息與本檔一律使用繁體中文**，與既有程式風格一致。

## 常用指令

```bash
npm run dev                 # 同時啟動 api(4000) 與 web(3000)，皆有熱重載
npm run dev:api             # 只跑後端；npm run dev:web 只跑前端
npm run typecheck           # 先 build shared，再檢查三個 workspace
npm run lint                # ESLint；lint:fix 自動修正
npm run format:check        # Prettier
npm test                    # 三個 workspace 的單元測試（不含整合測試）
npm run test:integration    # api 整合測試，需要 PostgreSQL
npm run build --workspace @ams/web   # 前端正式建置
```

### 單獨執行測試

```bash
cd apps/api && npx vitest run src/modules/leave/unit.test.ts                 # 單一單元測試檔
cd apps/api && npx vitest run --config vitest.integration.config.ts src/test/leave-unit.integration.test.ts
cd apps/api && npx vitest run --config vitest.integration.config.ts -t "上半天"   # 依名稱篩選
```

### 資料庫

```bash
npm run prisma:new -- <migration_name>   # 產生 migration 並立即套用
npm run prisma:deploy                    # 套用既有 migration
npm run db:seed                          # 初始資料（既有資料不覆寫）
npm run db:seed:demo                     # 示範組織：多層部門與數十位使用者（密碼 Demo1234）、待簽單據、外派案件
npm run mobility:import -- <檔案…>        # 匯入外派手冊 YAML（--yes 略過確認）
npm run prisma:studio
```

**不要用 `npm run prisma:migrate`**（`prisma migrate dev`）——它在遇到警告時會要求互動確認，
在此環境會卡住。改用 `prisma:new`，它以 `migrate diff` 產生 SQL 再 `migrate deploy` 套用。
需要回填資料的 migration 要手寫 SQL 並確保**回填在 DROP COLUMN 之前**。

Prisma 釘在根 `package.json`（6.12.0 exact），schema 在 `apps/api/prisma/schema.prisma`。

### 容器

```bash
npm run docker:dev          # db / pgadmin / mailpit / api / web 全部容器化
docker compose --profile dev up -d db pgadmin mailpit   # 只跑相依服務，前後端在主機跑
```

服務位址：web 3000、api 4000、pgAdmin 5050、Mailpit 8025、PostgreSQL 5432。
預設管理者 `admin@example.com` / `Admin1234`（`.env` 的 `DEFAULT_ADMIN_*`）。

要測試簽核得有多層主管，`db:seed:demo`（`apps/api/prisma/seed-demo.ts`）建立四層管理鏈與
請假／加班／補卡各數張待簽單據，帳號為 `<代號>@demo.local`。它直接以 Prisma 寫入並設定已知
密碼、關閉首次強制改密碼，因此在 `NODE_ENV=production` 下會拒絕執行；待簽單據一律走正式
service 建立，規則與使用者實際操作相同。`jp1@demo.local` 的語系偏好為日文，
登入即為日文介面、郵件也以日文寄送，用來驗證日文版。
`mob@demo.local` 是**非管理者**的外派承辦人（授予日本與印度），用來驗證承辦權限；
`hr@demo.local` 是管理者，本來就看得到所有國家，驗證不出權限是否生效。
外派示範案件為熊本攜眷（含逾期、卡關、已被取代的待辦）與印度駐點（抵達在未來），
套用 `apps/api/mobility-playbooks/` 下經查證的正式手冊。

## 環境變數

`.env` 為容器用組態；根目錄的 `.env.local`（git 忽略）覆寫本機開發用的值，
主要是把 `DATABASE_URL` 由 `db:5432` 改為 `localhost:5432`。

載入順序 `.env` → `.env.local`，由 Node 的 `--env-file-if-exists` 處理，
已寫在 `dev`、`db:seed` 與所有 `prisma:*` 指令中。**沒有用 dotenv 套件**，
新增需要環境變數的腳本時要自己加上這兩個旗標。

Vite 的 `envDir` 指向 repo 根目錄，所以前端與後端共用同一組 `.env`。

## 架構

### 三個 workspace 的分工

- `packages/shared` — **前後端的契約**：zod schema、列舉、錯誤代碼、DTO 型別。
  後端用它驗證請求，前端用它建構請求與翻譯錯誤。改這裡要 `npm run build:shared`
  才會被另外兩個 workspace 看到（`npm run typecheck` 與 `npm run dev` 已包含）。
- `apps/api` — Express + Prisma。`src/modules/<領域>/` 一個領域一個資料夾。
- `apps/web` — React + Vite + Ant Design + TanStack Query。

### 路由組裝

`apps/api/src/routes/index.ts` 是唯一的路由總表。每個模組匯出 `create<X>Router(deps)`，
`deps` 為 `RouterDeps { env, logger, prisma, mailer }`——依賴注入而非匯入單例，
整合測試才能替換掉 mailer（`RecordingMailer`）與資料庫連線。

### 錯誤契約（這是全系統的核心約定）

API 錯誤一律是 `{ error: { code, params?, fields? } }`，**伺服端絕不回傳顯示文字**。
前端以 `apps/web/src/lib/errors.ts` 依 `code` 查 `errors` 語系字典翻譯。
新增錯誤情境時必須：在 `packages/shared/src/errors.ts` 加代碼 →
在 `apps/web/src/i18n/locales/{zh-TW,en,ja}/errors.json` **每種語系都加**訊息，
否則 `apps/web/src/i18n/locales/consistency.test.ts` 會失敗。

同理，資料庫只存代碼（假別、狀態、角色、請假單位），顯示名稱由前端字典產生。

### 時間模型

「時間點」與「業務日期」是兩種不同的東西，混用會讓跨日班歸戶錯誤：

- 時間點一律以 UTC `timestamptz` 儲存。
- 業務日期是該時間點在 `Asia/Taipei` 下所屬的日期字串（`YYYY-MM-DD`）。
- 用 `apps/api/src/lib/datetime.ts` 的 `toBusinessDate()` 取「今天」，
  `fromBusinessDate()` 寫入 date 欄位，**不要用 `new Date()` 直接取日期**。

### 班表是所有時數計算的唯一依據

`apps/api/src/modules/calendar/workday.ts` 的 `ScheduleSpec` 與其純函式
（`dailyWorkMinutes`、`breakWindowOn`、`lateMinutes`、`earlyLeaveMinutes`…）
被打卡判定、請假換算、加班檢核與報表**共用**。改動這裡會同時影響四個領域，
對應的單元測試是第一道防線。

班表以明確時刻記錄休息時段（`breakStartMinute` / `breakEndMinute`，相同表示無休息），
不做任何位置推測。請假單位（整天／上半天／下半天／小時假）的起訖時間由
`apps/api/src/modules/leave/unit.ts` 的 `resolveLeaveWindow()` 推導，半天以休息時段切分。

單據存下的 `startAt` / `endAt` 才是權威時間；`unit` 只記錄輸入方式，
下游的重疊檢查、簽核展開、額度扣抵與報表都只讀時間，不需要理解單位。

### 基本班表與逐日班表（調班）

`users.work_schedule_id` 是**基本班表**；`daily_shift_assignments` 逐日覆寫某天套用的班別
（沒有資料列的日子即為基本班表）。調班只換時刻、休息與緩衝，**工作日一律沿用基本班表**
與公司行事曆，所以 `resolveWorkingDay()` 不需要知道調班存在。

「某人某日適用的班表」只有一個入口：`calendar.service.ts` 的 `getScheduleResolver()`
（區間，查詢數固定）與 `getScheduleOn()`（單日）。依日期的計算一律走它們；
`getBaseSchedule()` 只給特休核給與額度摘要做「一天＝幾小時」換算。原本的
`getUserSchedule()` 被刻意改名，迫使每個呼叫點重新選擇——**不要加回一個不帶日期的便利函式**。
多日的純函式（`computeLeaveDuration`、`resolveLeaveWindow`）收的是 `(date) => ScheduleSpec`。

調班模組在 `modules/shift/`：權限（`permission.ts`，管理者依部門授予，部門主管不會自動擁有，
被授權者不可調整自己）、換班銜接禁止組合（`transition.ts`，只比對相鄰且皆為工作日的兩天），
以及 `shift.service.ts` 的批次調班——整批在一個交易內「先套用、再檢核」，逐人取 advisory lock。
查詢他人班表用 `visibility.service.ts` 的 `canViewShiftsOf()`；調班權限**不擴及**出勤、假單、加班，
那些存取點仍只用 `canAccessUser()`。

### 簽核的單據類型必須窮盡式分派

`RequestType` 有請假、加班、補卡三種，`approval_steps` 以 `requestType + requestId`
多型指向單據。所有依類型分派的位置（`approval.service.ts`、`pending.service.ts`、
`notify.service.ts`）一律用 `switch` + `lib/exhaustive.ts` 的 `assertNever`，
新增第四種單據型別時漏改的分支會在 `npm run typecheck` 失敗。
**不要改回 `type === LEAVE ? A : B` 的二元條件**——那會讓新型別被靜默當成加班單。

依類型載入或結案單據走 `modules/approval/request-registry.ts`，不要各自寫 if/else。

### 人力儀表板的三個定義

`/hr-dashboard`（`modules/dashboard/`）只有管理者與主管看得到，可視範圍沿用
`users/visibility.service.ts` 的 `getVisibleUserIds()`：管理者回傳 null 表示不設限。

- **出勤率 = (應出勤日 − 曠職日) ÷ 應出勤日**，已核准的請假視為出席。缺勤判定走
  `modules/attendance/absence.ts` 的 `isAbsentDay()`，**月報與儀表板共用同一個純函式**，
  兩頁的數字必須對得上帳；不要在任一邊另外複製一份判定。
- **出勤指標只統計到今日**（`period.attendanceThrough`）。未來的工作日不會被判成曠職，
  計入分母會讓出勤率虛高。人力指標不受此限，可含預先登記的未來離職日。
- **在職與否由 `hireDate` 與 `terminationDate` 推導**，不維護人數快照表：補登過去的
  離職日時歷史的人數趨勢必須跟著修正，快照做不到。

資料一次撈齊（使用者／班表／行事曆／出勤／假單／調班共 6 次查詢）後在記憶體逐日推導，
**不要改用 `getWorkingDays()` 逐人呼叫**——那是單人介面，會造成 N+1。
整合測試以查詢計數守住這條界線。

依班別分組看**當日適用班表**（含調班）的 `work_schedules.code`（A／B／C／G／G1）而非名稱，
名稱是自由文字且含中文。分組單位是「人 × 日」：各班別的分母加總等於整體，
但同一人上過多種班會同時計入多組，各班人數加總可大於總人數——這不是缺陷。

### 外派模組（Global Mobility）

`modules/mobility/`：國家手冊（playbook → 依生效日的版本 → 步驟範本）定義手續，
案件登錄事件（抵達、住址變更）時依步驟展開成本人與眷屬的待辦並算出到期時間。

- **權限獨立於管理鏈**。`permission.ts` 只看兩件事：派駐國的承辦授權
  （`mobility_coordinator_countries`，管理者依國家授予；管理者本身視為全部國家）
  與「是不是外派者本人」。外派模組**完全不呼叫** `canAccessUser()` / `getVisibleUserIds()`，
  主管讀不到案件不是被排除，而是從來沒被納入；不要為了方便把管理鏈接進來。
  承辦人不得承辦自己的案件（`coordinatePermission()` 回傳 `self`，有專用錯誤代碼）。
- **到期時間用派駐地時區，不是業務日期**。計算集中在 `host-time.ts`，所有函式都要求
  明確的時區參數、沒有預設值；事件的發生日與時刻是**派駐地的牆上時間**。
  **這裡不得使用 `toBusinessDate()` / `fromBusinessDate()`**——那是台灣時間，
  會讓日本或印度的期限差一天。國家對時區的表是 shared 的 `MOBILITY_COUNTRY_TIMEZONES`，
  前後端共用。以日計的期限存為當地當天 23:59:59.999，呈現時只顯示日期；以小時計顯示到分鐘，
  並一律標示時區。
- **狀態只存六種**（todo、in_progress、blocked、done、not_applicable、superseded），
  「等待中」（前置未完成）與「逾期」在讀取時推導，不要存回資料庫。轉換規則在
  `task-transition.ts`，前端 `pages/mobility/display.ts` 有一份鏡像供按鈕判斷，改一邊要改另一邊。
- **證明文件不走共用附件**。存在獨立的 `mobility_evidence` 表與 `UPLOAD_DIR/mobility/`，
  下載走 `GET /mobility/evidence/:id`、以 `canViewCase()` 判斷。沿用 `attachments`
  會讓主管經由管理鏈讀到外派證件；不要合併。
- **手冊以 YAML 匯入**：`npm run mobility:import -- <檔案…>`，檢核（`playbook-validate.ts`）
  會一次回報所有問題。`needsReview: true` 是草擬與正式內容之間的閘門：帶著它的步驟**一律被拒絕匯入**，
  由審閱者查證法源與期限後逐條移除。不要為了讓匯入通過而由實作者移除它。
  已被事件採用的版本不可覆寫；事件建立時就鎖定所用版本，修正日期只重算到期時間。
- **通知**（`notify.job.ts`，`MOBILITY_NOTIFY_CRON`）以「已通知的到期時間」去重，
  事件修正後自然重新判定。管理者可用 `POST /mobility/notifications/run` 手動觸發。
  外派案件不是簽核單據，**不納入** `RequestType` 的窮盡式分派。
- 正式手冊在 `apps/api/mobility-playbooks/`，官方資料來源以 YAML 註解寫在各步驟上方
  （檔案格式沒有來源欄位）。`db:seed:demo` 也匯入這兩份正式手冊，示範案件依步驟代碼
  操作待辦；手冊改了步驟代碼，`seed-demo.ts` 的 `seedMobility()` 要跟著改（找不到會丟錯）。

### 前端慣例

- 所有 API 呼叫集中在 `apps/web/src/api/*.ts`，元件不直接用 axios。
- 憑證走 httpOnly cookie，`client.ts` 已處理 401 自動續期與重送。
- 新增任何顯示文字都要同時更新所有支援語系的字典（`SUPPORTED_LOCALES`：zh-TW、en、ja）。
  一致性測試以 zh-TW 為基準逐語系雙向比對鍵集合。日文術語（假別、補卡、簽核等）
  以 `openspec/changes/archive/2026-12-14-add-japanese-locale/design.md` 的 D7 術語表為準。
- 中日文共用漢字碼位但字形不同：字型堆疊依語系切換，`styles/ledger.css` 的
  `:root:lang(ja)` 與 `i18n/fonts.ts` 的 `FONT_STACK` 必須一致（`fonts.test.ts` 守住）。

## 測試策略

兩層分離，`npm test` 不會跑到整合測試：

- **單元測試**（`*.test.ts`）：純函式，不碰資料庫。時數換算、狀態判定、年資級距、
  zod schema、語系一致性都在這一層。
- **整合測試**（`*.integration.test.ts`）：透過 supertest 打真實 Express app 與真實 PostgreSQL。
  `globalSetup` 會在測試資料庫上跑 `migrate deploy`，因此**遺漏的 migration 會在這裡被抓到**。

整合測試的約束：

- 需要 `TEST_DATABASE_URL`，且資料庫名稱**必須含有 `test`**（`db.ts` 的防呆會拒絕執行，
  以免 `resetDatabase()` 清空開發資料庫）。
- 共用同一個資料庫，因此 `fileParallelism: false`、序列執行，整套約 3 分鐘。
- `NODE_ENV=test` 時 bcrypt cost 降為 4，否則整套會慢上一倍以上。
- 測試資料由 `src/test/factories.ts` 與 `leave-fixture.ts` 建立；改動班表或假別欄位時
  優先改工廠的預設值，多數測試檔就不必逐一修改。

## OpenSpec 工作流程

這個專案以 spec-driven 方式開發，`openspec/` 不是文件而是**開發流程的一部分**：

- `openspec/specs/<capability>/spec.md` — 主規格，描述系統現行的應有行為。
- `openspec/changes/<name>/` — 進行中的變更（proposal / specs delta / design / tasks）。
- `openspec/changes/archive/` — 已完成並歸檔的變更。

會改變外部可觀察行為的需求，先用 `/openspec-propose` 建立 change 並停下來給人審閱，
核准後才用 `/openspec-apply-change` 實作，完成後 `/openspec-archive-change`（會把 delta 合併回主規格）。
（OpenSpec 2.0 起只安裝 skill，舊的 `/opsx:*` 指令已移除。）
delta 的 `## MODIFIED Requirements` 必須包含該 requirement 的**完整內容**，
漏掉既有 scenario 會在 archive 時被拒絕。

純重構、工具調整這類不改行為的工作不需要開 change。

## 環境注意事項

- Windows 開發環境。git repo 已初始化（分支 main）。
- `.gitignore` 刻意把 `.claude/` 與 `openspec/` 納入版控（規格與工作流程是專案資產），
  只排除 `.claude/settings.local.json` 這個因機器而異的權限設定。
- OpenSpec skill 的正本在 `.agents/skills/`，`.claude/skills/openspec*` 是它的副本
  （本機未開 Windows 開發人員模式、`core.symlinks=false`，無法建立連結）。
  **不要手改這兩處的 skill**，升級 OpenSpec CLI 後在專案根目錄跑 `openspec update` 同步。
- 本機執行的 api dev server 會鎖住 Prisma 的 query engine DLL，
  `prisma:generate` 若報 EPERM，先停掉 dev server 再跑。
- 容器內的 tsx watch 抓不到 Windows 主機的檔案變更，改了 `apps/api/src` 要
  `docker compose ... restart api`。
- docker compose 的 override 檔對陣列是「附加」而非取代，`docker-compose.dev.yml`
  的 `web.ports` 用 `!override` 才不會把同一個主機埠綁兩次。
