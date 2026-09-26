## Why

目前系統只能逐月、逐部門查看出勤報表，看不到跨期間的人力樣貌：多少人、走了多少人、留任多久、各部門與各班別的出勤落差在哪。管理者要回答「這一季離職率多少」「哪個班別出勤最差」必須自行匯出 CSV 再用 Excel 拼湊。

本變更新增一頁給管理者與主管的彙總儀表板，把人力結構（人數、離職、年資、性別組成）與出勤表現（整體／部門／班別出勤率）放在同一個可自由選擇期間的畫面上，並可下鑽到每日人數明細定位問題日。

## What Changes

**新頁面**

- 新增 `/hr-dashboard`，只有管理者與主管可進入；一般使用者看不到選單項目，直接輸入網址也會被擋下。
- 所有指標共用同一組起訖日期，並提供常用區間快選（本月／上月／近 90 天／今年）。

**人力指標卡**

- Total Employees（期末在職人數）、Employee Left（期間離職人數）、Attrition Rate、Avg Tenure（在職者平均年資）。
- Attrition Rate = 期間離職人數 ÷ ((期初在職人數 + 期末在職人數) ÷ 2) × 100%。

**出勤指標**

- Attendance Rate (Overall) 大數字卡，以及 Attendance Rate by department、Attendance Rate by shift 兩張長條圖。
- 出勤率定義為 (應出勤日 − 曠職日) ÷ 應出勤日：已核准的請假視為出席，只有無故缺勤（曠職）計為未出勤。
- 點擊任一出勤率可下鑽為每日明細表格（Date / Expected HC / Attended HC / Absent HC / Attendance Rate），可切換依部門或依班別呈現，並可指定單一部門或班別。

**趨勢與組成**

- HC Growth 折線圖，可切換依月或依年彙總。
- Diversity % (Gender) 與 HC % by Department 兩張環圈圖。

**資料模型變更**

- `users` 新增 `terminationDate`（可為空）。狀態改為離職時必填；既有離職資料回填為空並排除於離職統計之外。
- `users` 新增 `gender`，四種值 `male` / `female` / `other` / `undisclosed`，預設 `undisclosed`，由管理者在使用者頁維護。
- `work_schedules` 新增唯一的 `code`（如 `A`、`B`、`C`、`G`、`G1`）。儀表板依代碼分組與標示，中文介面仍顯示既有的班表名稱。
- 初始資料補齊五個班別：A 06:00-14:00、B 14:00-22:00、C 22:00-06:00、G 08:00-16:40（唯一有 40 分鐘休息的班別）、G1 08:00-16:00。C 班跨日。

非破壞性：三個欄位皆為新增，既有欄位與 API 契約不變。`terminationDate` 與 `gender` 可為空或有預設值，`code` 對既有班表以名稱推導後回填，無法推導者留空並在儀表板歸入「Unassigned」。

## Capabilities

### New Capabilities

- `hr-dashboard`: 管理者與主管的人力與出勤彙總儀表板 — 期間選擇、人力指標、出勤率與其下鑽明細、人數趨勢與組成分佈，以及此頁的可視範圍規則。

### Modified Capabilities

- `user-management`: 新增使用者與修改使用者的欄位清單需納入性別；狀態改為離職時必須一併記錄離職日。
- `work-calendar`: 班表新增唯一代碼欄位，作為跨部門、跨語系的班別識別依據。
- `i18n`: 明訂「尚未翻譯的頁面」如何在不破壞雙語字典鍵集合一致性的前提下先行上線。

## Impact

**後端**

- 新增 `apps/api/src/modules/dashboard/`（service + routes），掛載於 `routes/index.ts` 的 `/api/dashboard`。
- 沿用 `modules/users/visibility.service.ts` 的 `getVisibleUserIds()` 決定可視範圍，沿用 `modules/calendar/workday.ts` 的工作日判定與 `resolveWorkingDay()`。
- `prisma/schema.prisma` 三個欄位與一份 migration（含 `work_schedules.code` 的回填）。
- `modules/users/user.routes.ts` 的建立與修改流程需處理 `gender` 與 `terminationDate`。

**前端**

- 新增 `apps/web/src/pages/dashboard/HrDashboardPage.tsx` 與 `apps/web/src/api/dashboard.ts`。
- `app/router.tsx` 新增路由與「管理者或主管」的守衛（既有的 `admin()` 只擋角色，需要新的包裝）。
- `layout/AppLayout.tsx` 依 `role === admin || isManager` 顯示選單項目。
- `pages/admin/UsersPage.tsx` 的表單新增性別與離職日欄位。

**相依套件**

- 新增 `recharts` 至 `apps/web`。目前前端沒有任何圖表套件。

**示範資料**

- `prisma/seed-demo.ts` 需補上帶離職日的離職者、各性別與各班別的分佈，否則 Attrition Rate 為 0、HC Growth 為平線、Diversity 環圈圖全部落在 `undisclosed`。

## Non-goals

- 不做薪資、招募、績效相關指標。
- 不做儀表板的 CSV／圖片匯出（既有報表頁已有 CSV 匯出，此頁暫不提供）。
- 不做自訂儀表板版面、不讓使用者增減或拖曳卡片。
- 不做預先彙總表或快取；所有數字比照既有報表由原始紀錄即時計算。
- 不做離職流程（交接、帳號停用排程、離職面談紀錄）；本次只新增離職日欄位供統計使用。
- 不做此頁的繁體中文翻譯。

## Assumptions

- **此頁暫時只有英文**。字串仍寫進 `zh-TW` 與 `en` 兩份字典以維持鍵集合一致性，但兩邊的值都先放英文；日後補翻譯只需改 `zh-TW` 的值，不必動程式。這是刻意的暫時狀態，需在 i18n 規格中明確記錄。
- 「主管」沿用既有定義：有下屬的使用者，而非獨立角色。主管看到的每一項指標都只統計其管理鏈下層；管理者看全公司。
- 期初在職人數指起始日當天仍在職者，期末在職人數指結束日當天仍在職者；判定依 `hireDate` 與 `terminationDate`。
- 年資以在職者的 `hireDate` 至期末日計算，離職者不計入 Avg Tenure。
- 出勤率的分母「應出勤日」沿用既有 `resolveWorkingDay()` 的判定，涵蓋班表工作日與公司行事曆的覆寫。
- 未指派部門的使用者在部門相關圖表中歸入「Unassigned」，不從分母剔除。
- 期間可跨越使用者的到職與離職，統計時每一日只計入當日在職者。
