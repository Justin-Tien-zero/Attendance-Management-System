## 1. 共用契約

- [x] 1.1 `packages/shared` 新增調班相關 zod schema 與 DTO：批次調班請求（`items[{ userId, date, workScheduleId | null }]`，上限 1000 筆，`reason` 選填）、排班表查詢參數與回應（含每格 `locked` 原因列舉 `past` / `clocked_in` / `has_request` / `non_working_day`）、銜接禁止組合、調班權限部門清單；以 schema 單元測試驗證上限、日期格式與 null 清除的解析
- [x] 1.2 `WorkingDayInfo` 新增 `scheduleCode`、`scheduleName`、`isAdjusted`；`/auth/me` 的 DTO 新增 `canAssignShifts`；`npm run typecheck` 通過
- [x] 1.3 新增錯誤代碼：不可調整自己班別、該日班別已鎖定、該日非工作日、該日已有單據、換班銜接違規（params 含 date、fromCode、toCode）、禁止組合重複，並在 `zh-TW` 與 `en` **兩份** `errors.json` 都加訊息；`npm test --workspace @ams/web` 的語系一致性測試通過

## 2. 資料庫與遷移

- [x] 2.1 `schema.prisma` 新增 `DailyShiftAssignment`、`ShiftEditorDepartment`、`ShiftTransitionRule` 三個 model 與 `User` / `Department` / `WorkSchedule` 的反向關聯（外鍵與 onDelete 依 design.md 的 Migration Plan）；以 `npm run prisma:new -- daily_shift_assignment` 產生並套用 migration，`npm run prisma:deploy` 無待套用項目
- [x] 2.2 在 migration 手寫 C→A、C→G、C→G1 預設禁止組合的 INSERT（依代碼 JOIN、`ON CONFLICT DO NOTHING`）；`seed.ts` 建立班表後補上相同邏輯；`seed.integration.test.ts` 斷言 seed 後存在三筆預設組合、重複執行 seed 不增加筆數
- [x] 2.3 `schema-constraints.integration.test.ts` 斷言：同一使用者同一日期的第二筆調班被唯一索引拒絕；被調班或禁止組合引用的班表在資料庫層無法刪除；刪除使用者時其調班與授權列一併刪除

## 3. 逐日班表解析（本次的核心）

- [x] 3.1 `calendar.service.ts` 新增 `getScheduleResolver(db, userId, from, to)` 與 `getScheduleOn(db, userId, date)`，回傳的班表取被指定班表的時刻／休息／緩衝、基本班表的 `workdays`，並帶 `scheduleId` / `code` / `name` / `isAdjusted`；單一使用者區間查詢的查詢次數固定，不隨天數增加（整合測試以查詢計數驗證）
- [x] 3.2 將 `getUserSchedule` 改名為 `getBaseSchedule`，`npm run typecheck` 列出的每個呼叫點逐一改用逐日解析；僅 `balance.service.ts` 與 `grant.service.ts` 保留基本班表。以 `grep -rn getBaseSchedule apps/api/src` 確認只剩這兩處（加上 calendar.service 內部）
- [x] 3.3 `computeLeaveDuration` 與 `resolveLeaveWindow` 改收 `scheduleOn: (date) => ScheduleSpec`；既有單元測試改傳常數函式後全部通過，並新增案例：多日整天假中間一天為 C 班、整天假起日與迄日班別不同、跨日班往前一天取前一天的班表
- [x] 3.4 `getWorkingDays` 改走逐日解析並填入新欄位；`calendar.integration.test.ts` 驗證 spec「查詢調班日的資訊」「調班不改變工作日」「變更基本班表後的調班」
- [x] 3.5 打卡狀態判定（`recalculateStatus`、`approvedLeavesOn`、`todayState`）、補卡（套用班表時刻與時刻落在班次內的檢核）、加班（班次重疊檢核）、請假（`calculateDuration`、`resolvePeriod`）、月報（`buildMonthlyReport`）全部改用該日班表；各領域整合測試新增一個調班日的案例：調為 A 班 06:20 打卡判定為遲到、調為 C 班的整天假為 22:00 至隔日 06:00 共 8 小時、調為 B 班後 09:00–12:00 加班不被拒絕、套用班表時刻的補卡取調班後的上班時刻、月報該日應出勤時數依調班班表
- [x] 3.6 儀表板在既有批次查詢中加入區間內調班查詢，逐日改用調班班表；`buildAttendance` 與 `buildDailyAttendance` 的班別分組改讀當日適用班表的代碼（design.md 決策九）。`dashboard.integration.test.ts` 的查詢計數由 5 改為 6，並覆蓋 hr-dashboard delta 的「依班別呈現」「調班日歸入調班的班別」「指定單一班別含調班日」「調班後依班別出勤率變動」，斷言各班別分母加總等於整體、人數加總可大於整體，並確認月報與儀表板對同一人同一期間的曠職日數一致
- [x] 3.7 儀表板依班別的區塊加註「同一人可能計入多個班別」的說明，`zh-TW` 與 `en` 字典同步（儀表板字典已雙語化，兩份各填對應語言）；以瀏覽器確認說明顯示

## 4. 調班領域

- [x] 4.1 新增純函式 `findTransitionViolations(days, forbidden)`；單元測試覆蓋 C→A、C→G、C→G1 違規，C→B、C→C 允許，中間隔非工作日不檢核，回傳第一筆違規的日期與兩個代碼
- [x] 4.2 新增調班權限判定 `canAssignShift(actor, target)`（管理者、本人不可、目標在職、目標部門屬於 actor 在職且部門啟用的授權）與 `visibility.service.ts` 的 `canViewShiftsOf`；單元或整合測試覆蓋 spec「調班權限的授予」的每個 scenario
- [x] 4.3 新增 `modules/shift/`：`PUT /api/shifts/assignments` 依 design.md 決策六的流程（權限 → advisory lock → 日期界線／工作日／既有單據 → 套用後銜接檢核 → 寫入與稽核），指定為基本班表時刪除該列，未實際改變時不寫稽核；`shift-assignment.integration.test.ts` 覆蓋 spec「逐日調班」「換班銜接限制」「調班稽核」的全部 scenario，含整批回滾後其他日期未改變
- [x] 4.4 新增 `GET /api/shifts/roster`：權限檢查、62 天上限、固定查詢數撈齊並回傳每格的班別與 `locked` 原因；整合測試覆蓋 spec「部門排班表」的 scenario 與查詢計數不隨成員數增加
- [x] 4.5 `GET /api/holidays/working-days` 查詢他人時改用 `canViewShiftsOf`；`visibility.integration.test.ts` 驗證調班權限者可讀成員班表、但讀其出勤或假單仍回傳權限不足
- [x] 4.6 管理者端點：`GET/PUT /api/shifts/editor-departments/:userId`、`GET/POST/DELETE /api/shifts/transition-rules`（重複組合回傳禁止組合重複的錯誤代碼，非管理者回傳權限不足）；班表刪除的「仍被使用」檢查擴及調班與禁止組合；整合測試覆蓋 work-calendar delta 的兩個新增刪除 scenario
- [x] 4.7 `/auth/me` 回傳 `canAssignShifts`（管理者或擁有至少一個有效授權部門）；`shift-assignment.integration.test.ts` 驗證授權前後的值；全部路由掛到 `routes/index.ts`

## 5. 前端

- [x] 5.1 `apps/web/src/api/shifts.ts` 集中調班、排班表、授權與禁止組合的 API 呼叫；`calendar.ts` 的型別跟上 `WorkingDayInfo` 新欄位；`npm run typecheck` 通過
- [x] 5.2 新增「我的班表」頁（`/my-shifts`，所有登入者可見）：月曆顯示每日班別代碼與時刻、調班標示、假日名稱；選單新增入口；`zh-TW` 與 `en` 字典同步新增文字，以瀏覽器確認調班日與假日的顯示
- [x] 5.3 新增「排班表」頁（`/shift-roster`，`canAssignShifts` 或管理者才顯示選單與可進入）：部門與月份選擇、成員 × 日期表格、多格選取後指定班別或回到基本班表、原因欄、鎖定格反灰並以 tooltip 說明原因、送出前以相同規則預先標示銜接違規；錯誤經 `errors.ts` 翻譯；兩份字典同步，以瀏覽器確認批次調班成功與 C→A 被拒的訊息
- [x] 5.4 班表管理頁新增「換班銜接限制」區塊（列表、新增、刪除）；使用者表單新增「調班權限：可管理部門」多選，基本班表變更且有未來調班時顯示提醒；兩份字典同步，以瀏覽器確認授權後該使用者重新登入即看得到排班表選單
- [x] 5.5 `npm run lint`、`npm run format:check`、`npm run build --workspace @ams/web` 通過

## 6. 示範資料與文件

- [x] 6.1 `seed-demo.ts` 為示範組織授予一位助理一個部門的調班權限，並建立數筆未來日期的調班；`npm run db:seed:demo` 後以該助理帳號登入可看到排班表
- [x] 6.2 更新 `CLAUDE.md`：「班表是所有時數計算的唯一依據」一節說明基本班表與逐日班表、`getBaseSchedule` 只用於天數換算；「人力儀表板」一節的查詢次數改為 6 次，「依班別分組看 `work_schedules.code`」改為依當日適用班表的代碼逐日分組；新增調班模組與權限的簡述

## 7. 端對端驗證

- [x] 7.1 `npm run typecheck`、`npm test`、`npm run test:integration` 全部通過
- [x] 7.2 以 `npm run dev` 手動走一次：管理者授權助理 → 助理在排班表將某員工下週五調為 C 班（隔天是週末）、嘗試把下週二調為 C 班被拒（週三仍為 G 班，C→G）→ 員工在「我的班表」看到週五 C 班並標示調班 → 員工對週五請整天假，試算為 22:00 至隔日 06:00 → 助理再調週五時被「已有單據」擋下
- [x] 7.3 `openspec validate daily-shift-assignment --strict` 通過
