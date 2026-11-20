# 出缺勤管理系統 (Attendance Management System)

企業內部的出缺勤管理系統：員工線上打卡、請假／加班申請與多關卡簽核、特休與補休額度管理、代理人制度、月度報表與 CSV 匯出，介面支援繁體中文／英文自動切換。

## 技術棧

| 層級   | 技術                                                                    |
| ------ | ----------------------------------------------------------------------- |
| 前端   | React 18 + Vite + TypeScript、Ant Design、TanStack Query、react-i18next |
| 後端   | Node.js 22 + Express + TypeScript、Prisma ORM、zod                      |
| 資料庫 | PostgreSQL 16                                                           |
| 容器   | Docker Compose（db / pgAdmin / Mailpit / api / web）                    |
| 共用   | `packages/shared`：型別、列舉、錯誤代碼、zod 驗證 schema                |

## 環境需求

- **Docker Desktop**（Windows / macOS）或 Docker Engine + Compose v2（Linux）。**尚未安裝者請先安裝並啟動 Docker Desktop**，否則 `docker compose` 指令無法執行。
- 僅在需要於主機直接執行測試或開發伺服器時才需要 **Node.js 22+ / npm 10+**。

## 快速啟動（開發環境）

```bash
cp .env.example .env          # 開發環境不需修改任何值
npm run docker:dev            # 等同 docker compose -f docker-compose.yml -f docker-compose.dev.yml --profile dev up -d --build
```

首次建置映像約需數分鐘。`api` 容器啟動時會自動執行 `prisma migrate deploy` 與 seed（建立預設管理者、標準班表 09:00-18:00／休息 12:00-13:00、內建假別、特休級距與簽核規則），之後才開始服務。

檢查狀態：

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml --profile dev ps
npm run docker:dev:logs       # 追蹤所有容器日誌
```

### 各服務的存取位址與預設帳號

| 服務           | 位址                                                  | 帳號 / 密碼（來自 `.env`）                                 |
| -------------- | ----------------------------------------------------- | ---------------------------------------------------------- |
| 前端           | <http://localhost:3000>                               | `admin@example.com` / `Admin1234`（`DEFAULT_ADMIN_*`）     |
| 後端 API       | <http://localhost:4000/api>（健康檢查 `/api/health`） | —                                                          |
| pgAdmin        | <http://localhost:5050>                               | 桌面模式免登入；`db` 伺服器已預先註冊，展開即可瀏覽資料表  |
| Mailpit 收信匣 | <http://localhost:8025>                               | 所有系統郵件（含新帳號的一次性密碼）都在這裡，不會寄到外部 |
| PostgreSQL     | `localhost:5432`                                      | `ams` / `ams_dev_password`（`POSTGRES_*`）                 |

開發模式下 `api` 與 `web` 皆掛載原始碼並支援熱重載（tsx watch / Vite HMR）。

### 停止與清除

```bash
npm run docker:dev:down                 # 停止容器，保留資料
docker compose --profile dev down -v    # 連同磁碟區一併刪除（資料庫、附件、pgAdmin 設定全部清除）
```

## 主要功能一覽

- **打卡**：網頁按鈕上／下班打卡，記錄來源 IP；依班表與緩衝分鐘自動判定遲到、早退、缺卡；管理者可補登並留稽核紀錄。
- **請假**：先選請假單位（整天／上半天／下半天／小時假），整天與半天的起訖時間由班表自動帶出，只有小時假需要選時刻；依假別、班表與行事曆自動換算時數；可指定代理人（代理人需接受）；附件上傳；試算可用額度。
- **班表**：上下班與休息皆以明確時刻設定（例如 08:00-16:40、休息 12:00-12:40），分鐘不限整點或半點；半天以休息時段為分界，因此休息不在班次正中央時上下半天的時數會不相等，實際請多少就扣多少。
- **加班**：申請時選擇「轉補休」或「領加班費」；核准時可調整核准時數；轉補休於核准時入帳並設定到期日；撤銷時自動扣回。
- **補卡**：忘記打卡時員工可自助申請補登，走與請假相同的簽核流程；核准後該日重新判定狀態並計入工時，報表另計補卡次數。管理者可設定補卡期限、每月次數上限與時刻填寫方式（自行輸入或一律套用班表時刻），逾限時員工送不出並提示洽管理者；**管理者的直接補登不受這些限制**。
- **簽核**：三種單據（請假、加班、補卡）共用同一套引擎，送單時依規則（單據類型、假別、部門、時數區間）展開關卡；特休超過三天預設兩關；支援批次核准、改派；簽核人請假期間待簽件自動轉給其已接受的代理人。
- **額度**：特休依勞基法年資級距於週年日自動核給（每日維護作業＋新增使用者時即時補核給）、到期遞延或失效；管理者可手動調整並保留異動歷程。
- **儀表板**：管理者與主管可見的人力與出勤彙總頁（`/hr-dashboard`，暫時只有英文）；人數、離職率、平均年資、整體／部門／班別出勤率、人數趨勢與性別及部門組成，期間可自由選取並可下鑽至每日人數明細。
- **報表**：個人／部門月報、異常出勤清單、假別額度總覽；四種報表皆可依當前篩選條件匯出 UTF-8（含 BOM）CSV，欄位標題依介面語系產生。
- **多語系**：`zh-TW` / `en`。首次造訪依瀏覽器語言自動選擇（`zh*` → 繁中，其餘 → 英文），可手動切換並記憶；登入後採用伺服端偏好；郵件依收件者語系選模板。
- **管理後台**：使用者（新增即寄送一次性密碼、停用時指定接手者）、部門樹、班表、行事曆（含年度批次匯入）、假別、簽核規則、額度管理、系統設定、寄送紀錄與失敗重送。

## 班表與請假單位的設定

請假的時數換算完全由班表決定，因此班表的休息時段必須設定正確。

**班表**（管理後台 → 班表）

| 欄位           | 說明                                               |
| -------------- | -------------------------------------------------- |
| 上班／下班時間 | 下班早於上班表示跨日班；分鐘不限整點或半點         |
| 休息開始／結束 | 必須完整落在上下班區間內；兩者相同表示沒有休息時段 |

單日應出勤時數＝上下班時間差 −休息時段長度。例如 08:00-16:40、休息 12:00-12:40 即為 8 小時。

**假別**（管理後台 → 假別）

| 欄位           | 說明                                                                           |
| -------------- | ------------------------------------------------------------------------------ |
| 允許的請假單位 | 未勾選的單位不會出現在申請頁。例如婚假、喪假可只開放整天                       |
| 最小時數單位   | 申請時數必須是它的倍數；小時假的時間選單也以此為間隔（5／10／15／20／30／60…） |
| 最少請假時數   | 單次申請的下限，必須是最小時數單位的倍數                                       |

**四種請假單位如何換算**（以 08:00-16:40、休息 12:00-12:40 為例）

| 單位   | 使用者輸入      | 系統推導的期間            | 時數       |
| ------ | --------------- | ------------------------- | ---------- |
| 整天   | 日期或日期區間  | 08:00 ~ 16:40             | 480 分     |
| 上半天 | 單一日期        | 08:00 ~ 12:00（休息開始） | 240 分     |
| 下半天 | 單一日期        | 12:40（休息結束）~ 16:40  | 240 分     |
| 小時假 | 日期 + 起訖時刻 | 依輸入，扣除重疊的休息    | 依實際時段 |

整天與半天略過「最小時數單位」檢核，因為時數由班表決定而非使用者輸入；「最少請假時數」則四種單位一律適用。

## 專案結構

```
apps/api/            Express API（src/modules/* 依領域分模組；prisma/ 為 schema、migrations、seed）
apps/web/            React 前端（src/pages/*、src/i18n/locales/{zh-TW,en}/*.json）
packages/shared/     前後端共用的型別、列舉、錯誤代碼與 zod schema
packages/handbook-ingest/  員工手冊的解析與切塊，供手冊問答使用（見該目錄的 README）
docker/              Dockerfile、nginx.conf、api / pgAdmin 的 entrypoint
docker-compose.yml   正式環境組態；docker-compose.dev.yml 為開發用 override
openspec/            需求規格（proposal / specs / design / tasks）
```

## 在主機上開發與測試（只有 db 與 pgAdmin 跑在 Docker）

```bash
npm ci
cp .env.example .env
docker compose up -d db pgadmin            # 只啟動資料庫與 pgAdmin（想收信再加 mailpit：docker compose --profile dev up -d mailpit）
```

在根目錄建立 `.env.local`（已被 git 忽略）覆寫容器專用的值；`npm run dev`、`db:seed` 與所有 `prisma:*` 指令會依序載入 `.env` → `.env.local`：

```dotenv
DATABASE_URL=postgresql://ams:ams_dev_password@localhost:5432/ams?schema=public
UPLOAD_DIR=./uploads
SMTP_HOST=localhost
```

```bash
npm run prisma:deploy && npm run db:seed   # 套用結構與初始資料（首次）
npm run dev                                # 同時啟動 api (http://localhost:4000) 與 web (http://localhost:3000)
```

也可以分開在兩個終端機執行 `npm run dev:api`、`npm run dev:web`。未啟動 Mailpit 時郵件會寄送失敗，但使用者建立、簽核等操作仍會成功，可稍後在「寄送紀錄」重送。

### 示範組織（測試簽核用）

要測試簽核流程得有多層主管與多個部門，逐一從介面建立太慢。以下指令會建立一組示範組織：

```bash
npm run db:seed:demo
```

內容為 7 個部門（示範總部 → 技術處／營運處 → 研發部／品保部／業務部／人資部）與 13 位使用者，
組成四層管理鏈，並送出請假、加班、補卡數張待簽單據。所有帳號的密碼皆為 `Demo1234`、
email 為 `<代號>@demo.local`（例如 `dev1@demo.local`、`rdmgr@demo.local`），不需首次改密碼。

簽核第一關是申請人的直屬主管，需加簽時第二關為主管的主管：以 `dev1` 送出的多日特休會展開
`rdmgr` → `cto` 兩關，其餘單據為 `rdmgr` 或 `salesmgr` 一關。`ceo` 與 `hr` 具管理者角色。

指令具冪等性，可重複執行；已有待簽的示範單據時不會重複建單。密碼固定，因此拒絕在
`NODE_ENV=production` 下執行。

### HR Dashboard（人力與出勤儀表板）

`/hr-dashboard`，僅管理者與主管可見。管理者看全公司，主管只看自己管理鏈下層的數字，
既非管理者也無下屬者看不到選單項目、直接輸入網址也會被導離。

內容分四區：人力指標卡（Total Employees、Employees Left、Attrition Rate、Avg Tenure）、
出勤率（整體／依部門／依班別）、HC Growth 折線圖（可切月／年），以及 Diversity % (Gender)
與 HC % by Department 兩張環圈圖。點任一出勤率可展開每日明細，並切換依部門或依班別呈現。

幾個容易誤解的定義：

- **出勤率 = (應出勤日 − 曠職日) ÷ 應出勤日**。已核准的請假視為出席，只有無故缺勤計為未出勤。
- **未來日期不計入分母**。未到的工作日不會被判成曠職，若計入會讓出勤率虛高，因此出勤指標
  只統計到今日為止，畫面上會標示 `Attendance metrics through <日期>`。
- **Attrition Rate = 期間離職人數 ÷ ((期初在職 + 期末在職) ÷ 2) × 100%**。分母為 0 時顯示 N/A。
- **Total Employees 是期末在職人數**，與出勤區的 headcount（期間內有應出勤日的人）不同：
  期中離職者算在後者不算在前者。
- 期間長度上限 **366 天**，超過會回傳 `date_range_too_long`。這頁不做預先彙總，所有數字
  由原始紀錄即時計算。

此頁**暫時只有英文**：字串仍走語系字典，但 `zh-TW` 與 `en` 兩份填的都是英文值，
日後補翻譯只需改 `zh-TW` 的值，不必動程式。

依班別分組看的是班表的 `code`（A／B／C／G／G1），不是班表名稱——名稱是自由文字且可能含中文。
沒有代碼的班表歸入 `Unassigned`，可在班表管理頁補上代碼。

品質檢查：

```bash
npm run typecheck          # 三個 workspace 的型別檢查
npm run lint               # ESLint
npm run format:check       # Prettier
npm test                   # 單元測試（shared 驗證 schema、api 純函式、web 語系一致性）
npm run test:integration   # api 整合測試（需要 db 容器；使用 TEST_DATABASE_URL 指向的 ams_test 資料庫）
```

`apps/web` 的語系一致性測試會比對兩份字典的鍵集合並確認所有錯誤代碼皆有翻譯；新增介面文字時請同時更新 `zh-TW` 與 `en`。

### 文字對比檢查

```bash
npm run check:contrast --workspace @ams/web
```

以無頭瀏覽器走訪數個頁面，對每個文字節點量**實際算出來的**前景色（含累積的 opacity）
與往上找到的第一個不透明底色，計算 WCAG 對比度；內文低於 4.5:1、大字低於 3:1 即失敗。

它**不在 `npm test` 裡**：需要 dev server 與資料庫正在執行（`npm run dev`），因此是獨立的一道關卡。

重點在於它會把只在互動後才存在的表面叫出來再量——提示訊息、圖表的 tooltip、停用態。
這類表面在靜止的 DOM 裡不存在，靜態掃描永遠看不到，而本專案的兩次對比缺陷都正好發生在那裡。
新增頁面時，請在 `apps/web/scripts/contrast-check.mjs` 的 `SURFACES` 補一筆，
並想一想該頁有沒有需要 `reveal()` 才出現的東西。

明知且可接受的低對比寫在同檔的 `ACCEPTED`，每筆都必須附理由——那是「已經判斷過」的清單，不是待辦清單。

環境變數：`CONTRAST_BASE_URL`、`CONTRAST_EMAIL`、`CONTRAST_PASSWORD`、`CONTRAST_CHANNEL`
（瀏覽器通道，預設 `msedge`；設為 `chromium` 則用 Playwright 內建）。

### 資料庫結構變更

```bash
npm run prisma:new -- <migration_name>     # 依 schema.prisma 差異產生 migration 並套用
npm run prisma:generate
```

## 正式環境

```bash
cp .env.example .env
# 依下方清單修改 .env
npm run docker:prod        # docker compose up -d --build（不含 Mailpit）
```

正式組態下 `web` 由 nginx 提供建置後的靜態檔（含 SPA 路由 fallback），`api` 以編譯後的 JavaScript 執行；兩者皆有健康檢查。

### `.env` 中正式環境必改的項目

| 變數                                                                                      | 說明                                                        |
| ----------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `NODE_ENV=production`                                                                     | 啟用 secure cookie、關閉錯誤堆疊輸出                        |
| `POSTGRES_PASSWORD`、`DATABASE_URL`                                                       | 資料庫密碼（兩處需一致）                                    |
| `JWT_ACCESS_SECRET`、`JWT_REFRESH_SECRET`                                                 | 以 `openssl rand -base64 48` 產生的隨機值                   |
| `DEFAULT_ADMIN_EMAIL` / `DEFAULT_ADMIN_PASSWORD`                                          | 首次啟動建立的管理者帳號                                    |
| `APP_BASE_URL`、`VITE_API_BASE_URL`                                                       | 前端與 API 的對外網址（CORS 與郵件連結依此產生）            |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_SECURE` / `SMTP_USER` / `SMTP_PASSWORD` / `MAIL_FROM_*` | 真實 SMTP 服務；**只需改環境變數即可切換，不需改程式**      |
| `PGADMIN_DEFAULT_PASSWORD`                                                                | 正式環境建議不對外開放 pgAdmin，或至少更換密碼並限制來源 IP |

程式碼在 `NODE_ENV=production` 且 `SMTP_HOST=mailpit` 時會拒絕啟動，避免正式環境誤用開發收信匣。

### 需備份的磁碟區

| 磁碟區             | 內容                                                     |
| ------------------ | -------------------------------------------------------- |
| `ams_db_data`      | PostgreSQL 資料（所有業務資料）                          |
| `ams_uploads_data` | 假單附件（`UPLOAD_DIR`）                                 |
| `ams_pgadmin_data` | pgAdmin 個人設定（可捨棄，重建時會自動重新註冊 db 連線） |

備份範例：

```bash
docker compose exec db pg_dump -U ams -d ams -Fc > ams-$(date +%F).dump
docker run --rm -v ams_uploads_data:/data -v "$PWD":/backup alpine tar czf /backup/uploads-$(date +%F).tgz -C /data .
```

## 時區與資料約定

- 資料庫一律以 UTC 儲存 `timestamptz`；所有「日期」歸戶（工作日、打卡日、請假天數）以 `APP_TIMEZONE=Asia/Taipei` 換算。
- 資料表只儲存代碼形式的列舉值（假別、狀態、角色），顯示文字一律由前端語系字典產生；API 錯誤回應為 `{ error: { code, params, fields? } }`，不含任何語言的敘述句。
- 使用者輸入的內容（事由、簽核意見、駁回原因）原樣儲存與顯示，不做翻譯。
