## Context

見 proposal.md「Why」。技術面的現狀約束：

- `ScheduleSpec`（`apps/api/src/modules/calendar/workday.ts`）是打卡判定、請假換算、加班檢核與報表共用的唯一班表介面，目前只有 `breakMinutes`。
- `breakWindow()`（`apps/api/src/modules/leave/duration.ts`）靠 `(span - breakMinutes) / 2` 推測休息位置，是本次要移除的猜測邏輯。
- 建立請假單的入口有兩個：`POST /api/leaves`（本人）與 `POST /api/leaves/for-user`（管理者代建），兩者共用 `createLeaveRequest()`；試算 `POST /api/leaves/preview` 走同一套時數換算。
- 既有 36 個整合測試檔中，`createWorkSchedule` 工廠預設 `breakMinutes: 60`，班表欄位變更會連帶影響大量測試資料。

## Goals / Non-Goals

**Goals:**

- 休息時段成為班表上的明確資料，所有共用計算改讀它，移除「假定在正中央」的推測。
- 請假單位的推導集中在單一純函式，讓伺服端與前端顯示共用同一套規則，且能以單元測試逐一驗證邊界。
- 班表與假別的設定粒度不受整點／半點限制。
- 遷移後既有假單的 `total_minutes` 不變。

**Non-Goals:**

- 不重構加班單的時段檢核（僅隨 `ScheduleSpec` 型別調整）。
- 不為既有假單回溯重算時數。
- 不調整前端以外的顯示層（報表欄位、CSV 標題不新增請假單位欄）。

## Decisions

### D1：班表以 `breakStartMinute` / `breakEndMinute` 取代 `breakMinutes`

兩個欄位皆為「距午夜的分鐘數」，與既有的 `startMinute` / `endMinute` 一致，避免同一張表混用兩種時間表示法。休息長度改為衍生值 `breakMinutes = breakEndMinute - breakStartMinute`，由 `workday.ts` 匯出一個 helper 提供，讓 `dailyWorkMinutes()` 與 `workedMinutes()` 不必各自計算。

跨日班的休息時刻以「上班日」為基準：若 `breakStartMinute < startMinute`，表示休息落在隔日，換算時間點時加 1440 分鐘，與 `scheduledWindow()` 處理 `endMinute` 的方式一致。

**替代方案**：保留 `breakMinutes` 並新增 `breakStartMinute`。否決，因為兩者可能不一致，會再度產生「以哪個為準」的分歧，正是這次要消除的問題。

### D2：請假單位的推導放在 `modules/leave/unit.ts` 純函式

新增 `resolveLeaveWindow(unit, date, schedule)` 回傳該單位在某一日的 `{ start, end }`：

- `full_day` → `scheduledWindow()` 的起訖
- `half_day_am` → 上班時刻 → 休息開始（無休息時段時為班次中點）
- `half_day_pm` → 休息結束 → 下班時刻（無休息時段時為班次中點）
- `hourly` → 直接採用使用者輸入的時刻

`full_day` 跨多日時，起點取首日的上班時刻、終點取末日的下班時刻；中間的非工作日仍由既有的 `computeLeaveDuration()` 逐日過濾，不需特別處理。

純函式不碰資料庫，與 `workday.ts`、`status.ts` 的既有分層一致，可直接單元測試。

**替代方案**：在 service 層內嵌推導。否決，因為前端顯示「系統推導的起訖時間」也需要同一套規則，抽成純函式後可透過 preview API 共用，不必在前端複製一份。

### D3：仍以 `startAt` / `endAt` 作為單據的權威時間，`unit` 只是輸入方式的紀錄

`leave_requests` 新增 `unit` 欄位，但重疊檢查、簽核展開、額度扣抵、報表統計全部繼續讀 `startAt` / `endAt`，不需要任何下游模組理解請假單位。這讓變更的影響面侷限在「建立與試算」這一段。

**替代方案**：以 `unit + date` 為權威、需要時再推導時間。否決，因為使用者的班表可能在事後被變更，會讓歷史單據的時數浮動，違反「變更班表不影響既有判定」的既有要求。

### D4：整天與半天略過「最小時數單位」檢核，但仍受「最少時數」約束

半天時數由班表決定（例如休息不在正中央時為 2 小時 30 分），若仍要求是最小單位的倍數，會讓合理的班表設定無法請半天。最少時數是使用者意圖層級的限制，兩種情況都應套用。

**替代方案**：半天一律無條件通過所有檢核。否決，假別若設定「單次至少 4 小時」，一個 2 小時 30 分的半天本就不該被接受，應如實回報錯誤讓管理者調整設定。

### D5：允許的請假單位以字串陣列儲存

`leave_types.allowed_units` 為 `text[]`，預設 `['full_day','half_day_am','half_day_pm','hourly']`。與 `work_schedules.workdays` 的 `Int[]` 同樣是 Postgres 原生陣列，不另建關聯表——這是設定值而非需要查詢的實體。

### D6：前端時間粒度由假別的 `minimumUnitMinutes` 驅動

`<DatePicker showTime={{ minuteStep: selectedType.minimumUnitMinutes }}>`。antd 的 `minuteStep` 必須能整除 60，因此假別的最小時數單位在 60 分鐘以內時 SHALL 限制為 60 的因數（1、2、3、4、5、6、10、12、15、20、30、60）；超過 60 分鐘者前端以 60 分鐘為間隔並交由伺服端驗證倍數。此限制寫在假別的驗證 schema，管理頁以選單而非自由輸入呈現。

## Risks / Trade-offs

- **[班表欄位變更牽動大量測試資料]** → `createWorkSchedule` 工廠同步改為接受 `breakStartMinute` / `breakEndMinute` 並提供合理預設（09:00-18:00、休息 12:00-13:00），多數測試檔不需逐一修改。
- **[遷移後既有假單時數與新規則不一致]** → 遷移刻意把既有班表的休息時段設在班次正中央，與舊程式的假定相同，因此既有假單若重算也會得到相同時數；`total_minutes` 保持原值不動。
- **[既有假單沒有 `unit` 值]** → 遷移時依起訖時間推導：涵蓋整個班次為 `full_day`，符合上／下半天窗口者對應標記，其餘一律 `hourly`。推導失準不影響任何計算，只影響列表顯示。
- **[半天時數不等分造成使用者疑惑]** → 請假表單在選擇半天後顯示系統推導的實際起訖時間與時數，讓差異在送出前就可見。
- **[`minimumUnitMinutes` 改為受限的選單是收斂既有自由度]** → 既有初始資料皆為 60，不受影響；自訂值若不在清單內，遷移時向上取最接近的合法值並記錄於遷移註解。

## Migration Plan

1. 單一 migration：
   - `work_schedules` 新增 `break_start_minute`、`break_end_minute`，以 `start_minute + floor((span - break_minutes) / 2)` 回填，再移除 `break_minutes`。
   - `leave_types` 新增 `minimum_leave_minutes`（預設等於 `minimum_unit_minutes`）與 `allowed_units`（預設四種全開）。
   - `leave_requests` 新增 `unit`，依起訖時間回填，無法歸類者為 `hourly`。
2. seed 的標準班改為明確的休息 12:00-13:00，維持單日應出勤 8 小時不變。
3. 回滾：此 migration 會移除 `break_minutes`，回滾需由備份還原；部署前先確認 `db_data` 磁碟區已備份（README 已載明備份指令）。
