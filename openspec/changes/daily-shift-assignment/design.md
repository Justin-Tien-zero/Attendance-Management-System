## Context

動機見 proposal.md。這裡只記錄影響做法的現況：

- **「某人某天的班表」目前不存在，只有「某人的班表」。** `calendar.service.ts` 的 `getUserSchedule(userId)` 回傳綁定班表，十一個呼叫點都以它代表「任何一天」：
  - 依日期使用（必須改為逐日）：`attendance.service.ts`（`approvedLeavesOn`、`recalculateStatus`、`todayState`）、`missing-punch.service.ts`（套用班表時刻、時刻落在班次內的檢核）、`leave.service.ts`（`calculateDuration`、`resolvePeriod`）、`overtime.service.ts`（班次重疊檢核）、`report/monthly.service.ts`、`calendar.service.ts` 的 `getWorkingDays`。
  - 與日期無關（維持基本班表）：`balance.service.ts` 的額度摘要與 `grant.service.ts` 的特休核給，兩者只用 `dailyWorkMinutes` 做「天 ↔ 小時」換算。
- **儀表板不走 `getWorkingDays`**：`dashboard.service.ts` 以 5 次查詢撈齊使用者／班表／行事曆／出勤／假單，在記憶體逐日以 `user.workScheduleId` 查班表。整合測試以查詢計數守住這條界線。
- **部門月報與異常清單**以 `buildMonthlyReport` 逐人呼叫，本來就是每人一組查詢；本次在每組內加一次查詢，不改變其複雜度。
- **純函式層已經是「給一份 ScheduleSpec 算一天」**：`resolveWorkingDay`、`scheduledWindow`、`lateMinutes`、`leaveMinutesOnDay`、`halfDayBoundary` 都以單日為單位。只有 `computeLeaveDuration` 與 `resolveLeaveWindow` 對多日區間只收一份班表。
- **可視範圍**集中在 `users/visibility.service.ts`；權限檢查用 `requireRole` 與 `assertCanAccessUser`。
- 跨日班的工時歸上班日，下班打卡會往前一天找未下班的紀錄（`findOpenRecordForClockOut`），這段邏輯與班表無關，不需修改。

## Goals / Non-Goals

**Goals:**

- 讓「某使用者某日適用的班表」只有一個解析入口，下游不可能繞過它而誤用基本班表。
- 單人多日的路徑維持一次撈齊、記憶體逐日判定；儀表板只多一次查詢。
- 調班的所有規則（權限、日期界線、工作日、既有單據、銜接）在單一交易內以「套用後的結果」檢核。

**Non-Goals:**

- 不重構純函式層的介面；`ScheduleSpec` 與 `workday.ts` 的函式簽章不變。
- 不處理調班與請假／加班送單之間的完整併發互斥（見風險）。

## Decisions

### 決策一：逐日覆寫表，而非班表版本或排班快照

新增 `daily_shift_assignments(user_id, work_date, work_schedule_id, assigned_by_id, created_at, updated_at)`，`(user_id, work_date)` 唯一。沒有資料列的日子即為基本班表。

- 替代方案 A：每人每天一列的完整排班表。否決：既有使用者都要回填，未來日期要預先產生，且「基本班表」這個概念會消失，管理者改綁定班表時不知道要改哪些列。
- 替代方案 B：基本班表加生效日（班表指派歷史）。否決：解決的是「長期改班」，表達不了「下週二單日 C 班」，輪班單位仍然無法使用。

覆寫只在與基本班表不同時存在；指定為基本班表即刪除該列（spec「指定與基本班表相同的班別」）。

### 決策二：逐日班表的解析集中於 calendar.service，舊函式改名

在 `calendar.service.ts` 新增：

- `getScheduleResolver(db, userId, from, to)`：一次撈出基本班表、區間內的調班與其班表，回傳 `(date) => EffectiveSchedule`。
- `getScheduleOn(db, userId, date)`：單日便利函式，內部即上者。

`EffectiveSchedule` = 被指定班表的時刻、休息與緩衝 ＋ **基本班表的 `workdays`** ＋ `{ scheduleId, code, name, isAdjusted }`。工作日沿用基本班表，是 spec「調班不改變工作日」的直接實作：`resolveWorkingDay` 完全不需要知道調班存在。

同時把 `getUserSchedule` **改名為 `getBaseSchedule`**。改名讓每個既有呼叫點都會在 typecheck 失敗，逼迫實作者逐一決定要基本班表還是逐日班表，不會有呼叫點被靜默遺漏。只有額度摘要與特休核給會改用 `getBaseSchedule`。

- 替代方案：保留 `getUserSchedule` 並加上選填的 `date` 參數。否決：漏傳 `date` 仍能編譯，結果就是「調班日用錯班」這種最難察覺的錯誤。

### 決策三：多日計算改收「班表解析函式」

`computeLeaveDuration` 與 `resolveLeaveWindow` 的 `schedule: ScheduleSpec` 參數改為 `scheduleOn: (date: string) => ScheduleSpec`。整天假的起點取起日的班表、終點取迄日的班表；逐日時數各取當日班表；跨日班往前多看一天時，前一天也取前一天的班表。

`WorkingDayInfo` 本身就帶有班次與休息時刻，但純函式需要的是完整的 `ScheduleSpec`（含緩衝與跨日判定），因此傳函式而非改用 `WorkingDayInfo`。單元測試以「傳入常數函式」覆蓋既有案例，行為與現在相同。

### 決策四：調班權限以「使用者 × 部門」授權表表達

新增 `shift_editor_departments(user_id, department_id, granted_by_id, created_at)`，複合主鍵。判定：

```
canAssignShift(actor, target) =
    actor.role === admin
 || (actor.id !== target.id
     && target.status === active
     && target.departmentId ∈ actor 的有效授權部門)
```

有效授權部門 = 授權列中，部門為啟用且 actor 本人在職者。

- 替代方案 A：新增 `scheduler` 角色。否決：spec 規定系統只有兩種角色，且角色表達不出「只能排生產一課」。
- 替代方案 B：沿用管理鏈可視範圍。否決：使用者選擇依部門授權；助理沒有下屬，管理鏈無從推導。
- 替代方案 C：在 `departments` 加陣列欄位。否決：無法建外鍵，停用使用者時無從連動。

授權與否另以 `canAssignShifts: boolean` 放入 `/auth/me`，供前端決定是否顯示「排班表」選單；伺服端仍逐筆檢查，前端旗標只影響介面。

`visibility.service.ts` 新增 `canViewShiftsOf(actor, target)`＝既有 `canAccessUser` **或** `canAssignShift`，只用於班表查詢端點。出勤、假單、加班的存取點繼續只用 `canAccessUser`，符合 spec「調班權限不擴及出勤資料」。

### 決策五：銜接禁止組合以班表 id 成對儲存

新增 `shift_transition_rules(id, from_schedule_id, to_schedule_id, created_at)`，`(from, to)` 唯一，兩個外鍵皆 `onDelete: Restrict`（spec：被引用的班表不可刪除）。

- 替代方案 A：寫死 C→A、C→G 於程式。否決：使用者選擇可由管理者維護。
- 替代方案 B：以班別代碼字串儲存。否決：代碼可為空、可被改名，外鍵才能保證規則指向存在的班表。
- 替代方案 C：以最短休息時數判定。否決：11 小時會連 C→B 一起擋掉，與使用者給的規則不符；列為 Non-goal。

檢核為純函式 `findTransitionViolations(days, forbidden)`：輸入為某人「受影響區間」內依日期排序的 `{ date, isWorkingDay, scheduleId }`（已套用本次批次），輸出違規的 `{ date, fromCode, toCode }`。受影響區間＝本批次該人最早日期的前一天至最晚日期的後一天。只比對日曆上相鄰且兩天皆為工作日者，中間隔非工作日即不比對。

### 決策六：批次調班在單一交易內「先套用、再檢核」

`PUT /api/shifts/assignments`，body 為 `{ items: [{ userId, date, workScheduleId | null }], reason? }`，上限 1000 筆。流程：

1. 驗證權限（逐位目標使用者）。
2. 開交易，依 userId 排序後對每位目標使用者取 `pg_advisory_xact_lock`，避免兩位排班者同時調整同一人的相鄰兩天而各自通過銜接檢核。
3. 逐筆檢核日期界線（今天需無上班打卡）、工作日、既有單據。
4. 在記憶體套用本批次後，對每位使用者跑決策五的純函式。
5. 全部通過才寫入（upsert／delete）並寫 `audit_logs`（`action = 'shift.assign'`、`entityType = 'user'`、`before/after` 為班表代碼與 id、`reason`），未實際改變者不寫。

任一筆失敗即拋出帶 `params: { userId, date, ... }` 的 `AppError`，交易回滾，符合 spec「整批拒絕」。錯誤只回報第一筆違規：多筆違規時前端修正後重送即可，回報全部需要新的錯誤結構，不值得。

「既有單據」的判定：請假以該日**原**與**新**班次時間窗的聯集比對 `startAt/endAt`；加班以 `workDate` 比對；補卡以 `workDate` 且待簽核比對。

- 替代方案：逐筆 API。否決：排班表一次調一週是常態，逐筆無法做「同批次內修正銜接」（spec 的 C→C 情境），也無法整批回滾。

### 決策七：今天的鎖定以「是否已有上班打卡」判定

今天可調整的條件是 `attendance_records` 該日不存在 `clockInAt`。過去的日期一律鎖定。使用者選擇了此方案；它讓排班者可處理臨時換班，同時保證已依舊班別判定過的出勤不會因改班而重算。

### 決策八：查詢端點

- `GET /api/holidays/working-days`（既有）：`WorkingDayInfo` 新增 `scheduleCode`、`scheduleName`、`isAdjusted`，改走逐日解析；他人資料的檢查改用 `canViewShiftsOf`。「我的班表」月曆直接使用這支端點，不另開。
- `GET /api/shifts/roster?departmentId&from&to`：排班表，區間上限 62 天（沿用 `DATE_RANGE_TOO_LONG`）。回傳成員清單、每格的班別／是否調班／是否工作日／`locked` 原因（`past`、`clocked_in`、`has_request`、`non_working_day`）。以固定查詢數撈齊（成員、班表、行事曆、調班、今日打卡、區間內的請假／加班／補卡），不逐人呼叫 `getWorkingDays`。
- `GET /api/shifts/editable-departments`：目前使用者可排班的部門（管理者為所有啟用部門），供排班表的部門選單。
- `GET/PUT /api/shifts/editor-departments/:userId`（管理者）：讀取與整組取代授權部門。
- `GET/POST/DELETE /api/shifts/transition-rules`（管理者）。

調班相關的端點全部收在 `/api/shifts` 底下而非分散到 `/api/users` 與 `/api/work-schedules`：後者已有 `/:id` 路由，`transition-rules` 會先被當成班表 id 驗證失敗；集中在一個模組也讓權限檢查只有一個出處。

### 決策九：儀表板多一次查詢，依班別改為逐日分組

在既有的 `Promise.all` 加入區間內可視使用者的調班查詢，記憶體中以 `Map<userId, Map<date, scheduleId>>` 查詢逐日班表。查詢數由 5 變 6，同步更新整合測試的計數與 CLAUDE.md。

`walkAttendance` 的 `visit` 回呼改為多帶一個「當日適用班表的代碼」，由走訪時已解析出的逐日班表取得。`buildAttendance` 的 `shiftKey` 與 `buildDailyAttendance` 的 `keyOf(…, SHIFT)` 都改讀這個逐日代碼，不再讀 `user.workScheduleId`。分組單位因此由「人」變成「人 × 日」：

- 分母分子：每格只屬於一個班別，各班別加總必然等於整體，`明細與彙總一致` 不受影響。
- 人數（`members`）：仍以 Set 去重，但同一人可同時出現在多個班別，各班別人數加總可大於整體。
- 部門維度維持以人分組，不受影響。

- 替代方案：維持依基本班表分組。否決：使用者要求班別修改後儀表板即時依實際班別調整；依基本班表會讓 C 班的出勤率混入其實上 G 班的日子。
- 替代方案：以「期間內上最多天的班別」把人歸到單一組。否決：分母仍會混入其他班別的日子，且多數決在天數相同時沒有明確答案。

### 決策十：前端

- **我的班表**（`/my-shifts`，所有人）：Ant Design `Calendar` 月檢視，格內顯示班別代碼 Tag 與時刻，調班以不同樣式標示，假日顯示名稱。
- **排班表**（`/shift-roster`，`canAssignShifts` 或管理者）：部門選擇 ＋ 月份；表格列為成員、欄為日期；可拖曳或 Shift 點選多格後以下拉選單指定班別或「回到基本班表」，附原因欄。鎖定格反灰並以 tooltip 說明原因。錯誤以既有 `errors.ts` 翻譯，銜接違規的訊息帶出日期與兩個班別代碼。
- **班表管理頁**新增「換班銜接限制」區塊；**使用者表單**新增「調班權限：可管理部門」多選。
- 所有文字同時加入 `zh-TW` 與 `en` 字典。

## Risks / Trade-offs

- [管理者修改基本班表後可能產生銜接違規，例如某人週一被調為 C 班、管理者將其基本班表由 C 改為 G，週二即成 C→G] → 本次不擋（Non-goal）。在使用者表單變更基本班表時，若該使用者有未來的調班，前端顯示提醒；排班表以警示樣式標出違規的相鄰格，讓排班者修正。
- [調班與請假／加班同時送出：請假換算用舊班次、調班檢核時假單尚未寫入] → 機率低（需同一人同一日同一瞬間）。調班交易內的 advisory lock 只保護調班彼此。接受此風險；若出現，排班表的「已有單據」標示會讓排班者發現。
- [`getBaseSchedule` 改名牽動十一個呼叫點與其測試] → 這正是決策二的目的；以 typecheck 與既有整合測試作為回歸防線。
- [部門月報逐人多一次查詢] → 部門月報本來就是逐人呼叫，查詢數由每人 N 變 N+1，不改變複雜度。
- [批次上限 1000 筆、排班表 62 天] → 一個 30 人的部門排一個月約 900 格，足夠；保護性上限，日後可調整。
- [依班別的人數加總大於整體人數，看起來像算錯] → 儀表板在依班別的區塊加註說明（兩份字典同步）；整合測試明確斷言「分母加總相等、人數加總可不等」，避免日後被當成缺陷「修正」。
- [錯誤只回報第一筆違規] → 前端在送出前以排班表資料做相同的銜接檢查與警示，降低來回次數；伺服端仍是權威。

## Migration Plan

1. 以 `npm run prisma:new -- daily_shift_assignment` 產生 migration，建立三張新表與索引：
   - `daily_shift_assignments`：`(user_id, work_date)` 唯一；`work_date` 索引；`user_id` → users `onDelete: Cascade`；`work_schedule_id` → work_schedules `onDelete: Restrict`；`assigned_by_id` → users `onDelete: SetNull`。
   - `shift_editor_departments`：`(user_id, department_id)` 主鍵；兩個外鍵 `onDelete: Cascade`；`department_id` 索引。
   - `shift_transition_rules`：`(from_schedule_id, to_schedule_id)` 唯一；兩個外鍵 `onDelete: Restrict`。
2. 在同一 migration 手寫預設禁止組合：
   ```sql
   INSERT INTO shift_transition_rules (id, from_schedule_id, to_schedule_id, created_at)
   SELECT gen_random_uuid(), f.id, t.id, NOW()
   FROM work_schedules f JOIN work_schedules t ON t.code IN ('A','G','G1')
   WHERE f.code = 'C'
   ON CONFLICT DO NOTHING;
   ```
   班別代碼不存在時 JOIN 不出資料，自然略過。`seed.ts` 補上相同邏輯，讓新環境（先 migrate 再 seed 建班表）也有預設值。
3. **不需要回填**：既有使用者沒有調班列，一律適用基本班表，行為與部署前完全相同；沒有任何授權列，部署後只有管理者能調班，直到管理者授權。
4. 回滾：三張表都是新增，回滾 migration 即可；程式回滾後 `getBaseSchedule` 的行為等同舊的 `getUserSchedule`。已產生的調班在回滾期間不生效。

## Open Questions

- 排班表的多格選取是以拖曳框選還是 Shift／Ctrl 點選為主，可在實作時依 Ant Design 表格的可行性決定，不影響 API 與規格。
