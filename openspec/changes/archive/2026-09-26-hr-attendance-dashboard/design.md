## Context

見 proposal.md 的 Why。以下只列出會左右實作方式的現況限制。

- 既有的月報 `modules/report/monthly.service.ts` 已經逐日判定出勤狀態，其中「缺勤」的定義是：**已過去的工作日、無打卡紀錄、且非整日請假**。儀表板必須沿用同一套定義，否則同一份資料在兩頁會得出不同數字。
- `modules/calendar/calendar.service.ts` 的 `getWorkingDays(prisma, userId, from, to)` 是**單一使用者**的介面，內部各自查一次班表與行事曆。儀表板要算的是「數十至數百位使用者 × 數十至數百天」，直接沿用會造成 N+1。
- `modules/users/visibility.service.ts` 的 `getVisibleUserIds(prisma, actor)` 對管理者回傳 `null` 表示不設限，其餘回傳可見的使用者識別碼清單。這是既有的可視範圍慣例，儀表板沿用。
- 目前 `users` 沒有離職日與性別，`work_schedules` 沒有代碼；`apps/web` 沒有任何圖表套件。
- 專案慣例：資料庫只存代碼，顯示文字由前端語系字典產生；API 錯誤只回代碼不回文字。

## Goals / Non-Goals

**Goals:**

- 單次查詢就能算出整頁所有指標，避免逐使用者、逐日的往返查詢。
- 儀表板的出勤數字與既有月報**可對帳**：同一使用者、同一期間，儀表板的應出勤日與缺勤日必須等於月報的 `expectedDays` 與 `absentDays`。
- 三個新欄位對既有資料與既有 API 皆為非破壞性。
- 此頁先上英文，日後補中文翻譯不需要改程式。

**Non-Goals:**

- 不做預先彙總表、物化視圖或快取層。規格已要求即時計算。
- 不做圖表的伺服端繪製或匯出。
- 不重構既有月報去共用程式碼。兩者的輸出形狀差異大（月報是逐日明細、儀表板是跨人彙總），硬抽共用層會讓兩邊都變複雜；改為共用**純函式層**（`workday.ts` 與缺勤判定）而非 service 層。

## Decisions

### D1：新增獨立的 `modules/dashboard/`，不掛在 `modules/report/` 之下

儀表板的輸入（期間 + 可視範圍）與輸出（跨人彙總）都與既有報表不同，報表模組已有 8 條路由，再塞進去會讓該模組同時負責兩種資料形狀。

**替代方案：併入 `report.routes.ts`。** 否決理由：`modules/<領域>/` 一個領域一個資料夾是專案既有結構，人力指標（離職率、年資、性別組成）不屬於「出勤報表」這個領域。

### D2：四個端點而非一個大端點

- `GET /api/dashboard/workforce` — 人力指標卡 + HC Growth + 兩張環圈圖
- `GET /api/dashboard/attendance` — 整體 / 依部門 / 依班別的出勤率
- `GET /api/dashboard/attendance/daily` — 下鑽的每日明細
- 三者共用 `from`、`to` 查詢參數，第三個另加 `dimension`（`department` | `shift`）與可選的 `departmentId` / `scheduleCode`

拆開的理由：下鑽明細只在使用者點擊後才需要，合併成一個端點會讓首次載入白白算一次逐日矩陣。人力與出勤分開則讓兩張卡片可獨立重載、其中一邊變慢不拖累另一邊。

**替代方案：單一 `GET /api/dashboard` 回傳整頁。** 否決理由：下鑽的資料量隨期間長度線性成長，綁在首次載入不划算。

### D3：一次載入、記憶體內逐日推導，不呼叫 `getWorkingDays`

流程固定為：

1. 依可視範圍撈出使用者（含 `hireDate`、`terminationDate`、`departmentId`、`workScheduleId`、`gender`），一次查詢。
2. 撈出全部班表與期間內的行事曆，各一次查詢，建成 `Map`。
3. 撈出期間內可見使用者的出勤紀錄與已核准假單，各一次查詢。
4. 逐使用者 × 逐日在記憶體內跑 `resolveWorkingDay()` 與缺勤判定，同時累加到各個分組桶（整體 / 部門 / 班別 / 每日）。

總查詢數固定為 5 次，與使用者數和天數無關。

**替代方案 A：沿用 `getWorkingDays(prisma, userId, ...)` 逐人呼叫。** 否決理由：N+1，58 人就是 116 次查詢，正式環境數百人不可行。
**替代方案 B：用 SQL 聚合直接算完。** 否決理由：工作日判定牽涉班表跨日、行事曆覆寫、請假時間窗交集三層邏輯，寫成 SQL 會讓 `workday.ts` 的純函式失去唯一依據的地位，與 CLAUDE.md 的約定衝突。

### D4：缺勤判定抽成共用純函式，月報與儀表板同時改用

把月報裡「已過去的工作日、無打卡、非整日請假 → 缺勤」這段抽到 `modules/attendance/absence.ts` 的純函式，月報與儀表板都呼叫它。這是兩者能對帳的唯一保證；留在月報內部靠複製貼上遲早會分岔。

抽出時 MUST 不改變月報既有的輸出，既有的月報整合測試即為回歸防線。

### D5：期間結束日超過今日時，分母只計到今日

月報的缺勤判定有 `date < today` 這個條件：未來的工作日不算缺勤。若儀表板把未來日算進應出勤日數，分母膨脹而分子不變，出勤率會被灌水（選「今年」時尤其明顯）。

因此出勤相關指標的實際統計區間為 `[from, min(to, today)]`。人力指標不受此限——期末在職人數與 HC Growth 對未來日期仍有意義（已登記未來離職日者）。

回應中 MUST 附上實際採用的出勤統計結束日，讓前端能標示「Attendance metrics through <date>」，避免使用者以為數字涵蓋整個選取期間。

### D6：在職與否由 `hireDate` / `terminationDate` 推導，不建人數快照表

某日在職 = `hireDate <= 該日` 且（`terminationDate` 為空 或 `terminationDate > 該日`）。HC Growth 的每個資料點就是把這個判定套用在該月／該年的最後一日。

**替代方案：每日或每月寫一筆 headcount 快照。** 否決理由：規格要求即時計算；快照表需要排程維護，且補登過去的離職日時歷史點位不會跟著修正。

### D7：`gender` 以代碼儲存於 `users`，四個值定義在 `packages/shared`

`male` / `female` / `other` / `undisclosed`，`@default("undisclosed")`，`NOT NULL`。顯示文字走前端字典，與假別、單據狀態的既有做法一致。

**替代方案：可為 null 表示未揭露。** 否決理由：null 同時意味「沒填」與「不願揭露」，統計時無法區分；用明確的 `undisclosed` 讓環圈圖誠實呈現資料完整度。

### D8：`terminationDate` 可為空，且只在狀態為離職時有值

`DATE` 型別（非 `timestamptz`）——離職是業務日期而非時間點，與 `hireDate` 一致。

一致性由應用層維護：狀態改為 `resigned` 時必填，改離開 `resigned` 時清空。**不加資料庫 CHECK 約束**，因為既有的 `resigned` 資料回填為 null 會立刻違反該約束。

既有 `resigned` 且無離職日者，依規格排除於 Employee Left 與離職率分子之外。目前開發資料庫的 58 位使用者全為 `active`，實務上不受影響。

### D9：`work_schedules.code` 為可為空的唯一欄位，以名稱回填

`VARCHAR(10)`、`UNIQUE`、可為空。migration 以既有名稱推導：`A班`→`A`、`G班`→`G`，推導不出的留空。可為空是必要的——既有班表由管理者自由命名，不保證推得出代碼，強制 `NOT NULL` 會讓 migration 無法套用。

依班別分組時，`code` 為空者歸入 `Unassigned`。

**替代方案：用班表名稱當分組鍵。** 否決理由：名稱是自由文字且可能含中文，違反「資料庫存代碼、顯示文字由前端產生」的約定，也讓全英文頁面冒出中文座標軸。

### D10：前端圖表用 Recharts，頁面以 `React.lazy` 分割

Recharts 是 React 原生的 SVG 圖表庫，`BarChart` / `LineChart` / `PieChart`（環圈以 `innerRadius` 達成）三種即可覆蓋全部需求，與 Ant Design 無樣式衝突。

**替代方案 A：AntV G2Plot。** 否決理由：與 Ant Design 同源但打包體積大上數倍，本頁只用到三種基本圖形。
**替代方案 B：Chart.js + react-chartjs-2。** 否決理由：Canvas 繪製，字體與深淺色主題的整合不如 SVG 直接，且需要額外的 ref 管理。

以 `React.lazy` 動態載入此頁，讓不進儀表板的使用者不必下載 Recharts。

### D11：權限守衛沿用 `role === admin || isManager`

登入回應已含 `isManager`，前端據此決定選單與路由守衛；後端則以 `getVisibleUserIds()` 的結果判定：回傳 `null`（管理者）或非空清單（有下屬）才放行，其餘回權限不足。

既有的 `admin()` 路由包裝只擋角色，需新增一個 `adminOrManager()` 包裝，不修改既有的。

### D12：英文介面走字典，兩份字典填相同英文值

新增 `dashboard` namespace，`zh-TW` 與 `en` 兩份的鍵與值都相同（皆為英文）。`consistency.test.ts` 比對的是鍵集合，因此仍會通過；日後補翻譯只改 `zh-TW` 的值。

**替代方案：直接把英文硬寫在元件裡。** 否決理由：違反 i18n 規格「介面中 MUST NOT 出現硬編碼的顯示文字」，且日後翻譯要逐一挖出字串。

### D13：期間長度上限 366 天

超過的查詢回傳日期區間不合法的錯誤代碼。沒有上限時，使用者選五年會讓步驟 3、4 的記憶體用量與運算時間失控，而這頁沒有快取可以兜底。366 天足以涵蓋「今年」與任意單一年度。

## Risks / Trade-offs

- **大型組織的運算成本** → 查詢次數固定為 5 次，但逐日矩陣是 O(使用者數 × 天數)。以 D13 的 366 天上限，1000 人約 36.6 萬格，單次計算仍在可接受範圍；若日後成為瓶頸，再導入預先彙總（需另開 change，因為規格明訂即時計算）。
- **抽出缺勤判定可能改動月報行為** → 抽出時只搬移不改邏輯，並以既有月報整合測試為回歸防線；任務清單中將「月報既有測試全數通過」列為該步驟的驗證條件。
- **既有 `resigned` 使用者無離職日，離職率會偏低** → 規格已明訂排除，並在管理介面上要求日後的離職操作必填。目前無此類資料。
- **未來日期灌水出勤率** → D5 以 `min(to, today)` 截斷，並在回應中回報實際統計結束日。
- **`work_schedules.code` 回填不完整** → 推導不出者留空並歸入 `Unassigned`，管理者可事後於班表頁補上；不因此阻擋 migration。
- **Recharts 增加前端體積** → 以 `React.lazy` 分割此頁，其他頁面不受影響。
- **示範資料不足使頁面看起來是壞的** → Attrition Rate 為 0、HC Growth 平線、Diversity 全部落在 `undisclosed` 都是「資料正確但看不出效果」。任務清單中包含擴充 `seed-demo.ts`。

## Migration Plan

單一 migration，以 `npm run prisma:new -- hr_dashboard_fields` 產生後手工補上回填與索引。順序如下：

1. `ALTER TABLE users ADD COLUMN gender VARCHAR(20) NOT NULL DEFAULT 'undisclosed';`
2. `ALTER TABLE users ADD COLUMN termination_date DATE;`（可為空，既有列自然為 null）
3. `ALTER TABLE work_schedules ADD COLUMN code VARCHAR(10);`
4. **回填 `code`**：以既有名稱推導（`A班`→`A`、`G班`→`G`），推導不出者留空。此步驟 MUST 在建立唯一索引之前。
5. `CREATE UNIQUE INDEX work_schedules_code_key ON work_schedules (code) WHERE code IS NOT NULL;`（部分唯一索引，讓多筆空值並存）
6. `CREATE INDEX users_termination_date_idx ON users (termination_date);`（HC Growth 與離職率會以離職日篩選）
7. **補齊班別**：以 `code` 為鍵 upsert 五個班別（A 06:00-14:00、B 14:00-22:00、C 22:00-06:00、G 08:00-16:40 休息 12:00-12:40、G1 08:00-16:00）。既有的 `A班` 與 `G班` 只補 `code` 不覆寫其餘欄位，避免蓋掉管理者調整過的緩衝分鐘數。

同樣的 upsert 邏輯需同步寫進 `prisma/seed.ts`，讓全新資料庫也得到五個班別。

**回滾**：三個欄位皆為新增，移除欄位即可還原，不會遺失既有資料。已寫入的 `termination_date` 與 `gender` 會一併消失，回滾前需先匯出。實務上此變更不需回滾——舊版程式不讀這三個欄位，可直接部署舊版前端與後端而保留欄位。
