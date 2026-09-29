---
version: 1
slug: "src-pages-dashboardpage-tsx"
primary_target: "src/pages/DashboardPage.tsx"
related_targets: ["src/pages/auth/LoginPage.tsx","src/pages/attendance/AttendancePage.tsx","src/pages/leave/LeaveFormPage.tsx","src/pages/approval/ApprovalsPage.tsx","src/layout/AppLayout.tsx"]
---

## Scope

核心動線的五個面：首頁／打卡（主面，招牌畫面）、登入、出勤紀錄、請假申請、待簽核，加上外framework的導覽殼。管理後台的 9 頁本輪不動，但必須能在同一套世界下並存而不出現斷層。

Visitor mode：**Operate**。兩種情境共用一個世界的兩種紙 —— 現場的深色面（站著、匆忙、共用終端），辦公室的淺色面（久坐、密集比對）。

## Audience and job

現場：A／B／C 三班輪值人員，在交接的幾分鐘內打卡或送出申請，不受訓、不看說明。
辦公室：主管與 HR，處理簽核、查報表、比對數字。

Action：打卡（主要，位於首頁 `/`）、送出請假、核准或駁回。
Constraints：33 頁的功能與 471 個整合測試所描述的行為不得改變；雙語字典鍵集合一致性不得破壞；路由路徑維持；管理後台續用 Ant Design，核心頁可脫離。班次起訖與休息時段取自 `GET /api/holidays/working-days`，不新增後端端點。

## Direction contract

**THESIS** 輪班制度的原型不是打卡鐘，是航海的值更表：四小時一更、鐘響交接、每一筆時刻都有人簽名負責。這個系統就是那本簿子。它拒絕企業後台的預設排列 —— 白色卡片浮在灰底上、圓角、陰影、藍色主色、把出勤攤成一堆互不相干的方塊。

**OWN-WORLD** 同一世界的兩種紙：現場面為深海軍藍 #17202e，辦公室面為帳冊冷白 #e8e6e0，墨為藍黑 #1d2b3a。分隔一律靠帳冊劃線（水平欄線），沒有卡片、沒有陰影、沒有圓角。警示紅 #c4362a 全系統唯一，只用於逾期、駁回、缺卡；黃銅 #9a7b3f 只用於已簽結案的戳記。狀態靠整列反白，不再加第二種顏色。數字一律等寬對齊，選取色、游標、捲軸、焦點框皆取自本調色盤。

**STORY** 使用者理解「我這一更的時間被記下來了，而且有人負責」，相信任何一個數字都能追回它的來源，然後在三秒內完成打卡離開。

**FIRST VIEWPORT** 首頁 `/` 是一本攤開的值更簿。左頁 58%：今天這一更的垂直時間刻度，自 `shiftStartTime` 至 `shiftEndTime`，休息時段是刻度上一段凹口，`clockInAt` 與 `clockOutAt` 以墨點釘在刻度對應位置，此刻以一條細游標線標出。右頁 42%：最上方一塊 240px 見方的方形戳記塊，那就是打卡鍵，依 `nextAction` 切換上班／下班／本更已結；其下是簽名欄，列出今日狀態、已計工時與這一更剩餘時間。待簽件數與各假別餘額不是卡片，是右頁下緣的帳冊邊欄條目，每列一條劃線。沒有頂部導覽列，導覽是左緣一條窄的書邊標籤。

**FORM** 航海值更表與甲板日誌，我排序清單的第 5 位；seed key 7ab4b2f2。招牌互動：戳記落下 —— 按下時戳記塊下沉 2px，左頁刻度上以 120ms 墨水暈開長出該時刻的墨點。這是全系統唯一的慶祝動作。動作語法只有兩種：墨水暈開（僅打卡瞬間）與整列反白的即時切換（無過渡）；捲動不視差、不淡入。

**FINISH** unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

## Unresolved

無障礙目標等級未定；現場終端的實際硬體與螢幕尺寸未知（戳記塊尺寸暫以 240px 與觸控優先假設，待實機修正）；是否需要離線支援未定。
