## 1. 共用型別與錯誤代碼

- [x] 1.1 於 `packages/shared` 新增 `LeaveUnit` 列舉（`full_day`／`half_day_am`／`half_day_pm`／`hourly`），驗證 `npm run build --workspace @ams/shared` 通過且可由 api 與 web 匯入
- [x] 1.2 新增錯誤代碼 `below_minimum_leave_minutes`、`leave_unit_not_allowed`、`unit_requires_single_date`、`break_window_outside_shift`、`minimum_leave_not_multiple_of_unit`，驗證前端語系一致性測試（要求所有 ErrorCode 皆有 zh-TW 與 en 翻譯）通過
- [x] 1.3 修改班表 schema：以 `breakStartMinute`／`breakEndMinute` 取代 `breakMinutes`，加入「休息時段須落在班次區間內」與「結束不早於開始」的 refine，驗證 shared 單元測試涵蓋合法、越界與顛倒三種輸入
- [x] 1.4 修改假別 schema：新增 `minimumLeaveMinutes`、`allowedUnits`（非空集合），`minimumUnitMinutes` 限制為 60 的因數或 60 的倍數，加入「最少時數須為最小單位倍數」的 refine，驗證 shared 單元測試涵蓋各項拒絕條件
- [x] 1.5 修改建立請假單 schema：改為 `unit` + `date`（整天可為日期區間）+ 小時假的 `startTime`／`endTime`，驗證 shared 單元測試確認非小時假傳入時刻會被拒絕

## 2. 資料庫結構與遷移

- [x] 2.1 更新 `schema.prisma`：`work_schedules` 改欄位、`leave_types` 新增兩欄、`leave_requests` 新增 `unit`，驗證 `npm run prisma:generate` 成功
- [x] 2.2 以 `npm run prisma:new` 產生遷移並補上回填 SQL（休息時段回填至班次正中央、`minimum_leave_minutes` 預設等於 `minimum_unit_minutes`、`allowed_units` 四種全開、`unit` 依起訖時間推導），驗證 `npm run prisma:deploy` 在既有資料的開發資料庫上成功且既有假單的 `total_minutes` 未變動
- [x] 2.3 更新 seed：標準班改為休息 12:00-13:00、各內建假別設定合理的最少時數與允許單位（婚假／喪假／產假／陪產假僅整天），驗證重跑 seed 後單日應出勤時數仍為 8 小時

## 3. 班表與工作日判定

- [x] 3.1 更新 `workday.ts` 的 `ScheduleSpec` 與 `dailyWorkMinutes`／`workedMinutes` 改用休息時段長度，新增 `breakMinutesOf` 與 `breakWindowOn` helper（含跨日班處理），驗證 `workday` 單元測試涵蓋一般班、跨日班與無休息時段三種情境
- [x] 3.2 更新 `calendar.service.ts` 與 `WorkingDayInfo`，讓工作日查詢回傳該日班次與休息時段的起訖時刻，驗證整合測試確認回應包含四個時刻且與班表一致
- [x] 3.3 更新班表 CRUD 路由以接受新欄位並回傳 `dailyWorkMinutes`，驗證整合測試涵蓋建立成功、休息越界被拒、休息顛倒被拒
- [x] 3.4 更新測試工廠 `createWorkSchedule` 的預設值與參數，驗證既有 36 個整合測試檔全數通過

## 4. 請假單位與時數換算

- [x] 4.1 移除 `duration.ts` 中以班次中點推測休息位置的 `breakWindow`，改用班表的休息時段，驗證 duration 單元測試確認休息不在正中央時的換算結果正確
- [x] 4.2 新增 `modules/leave/unit.ts` 的 `resolveLeaveWindow(unit, date(s), schedule)` 純函式，驗證單元測試涵蓋整天、跨多日整天、上半天、下半天、無休息時段的半天與跨日班六種情境
- [x] 4.3 更新 `leave.service.ts` 的建立流程：依單位推導起訖時間、檢核允許單位、檢核最少時數、整天與半天略過最小單位檢核，驗證整合測試涵蓋每一條檢核的拒絕路徑與對應錯誤代碼
- [x] 4.4 更新請假試算 API 使其接受請假單位並回傳推導後的起訖時間與逐日時數，驗證整合測試確認半天試算回傳的起訖時間與班表休息時段一致
- [x] 4.5 更新管理者代建請假單的路徑共用同一套單位推導，驗證整合測試確認代建的半天假單時數與本人申請一致
- [x] 4.6 於請假單查詢與詳情回應中帶出 `unit`，驗證整合測試確認建立後查詢可取回原選單位

## 5. 假別維護

- [x] 5.1 更新假別 CRUD 路由與回應以包含 `minimumLeaveMinutes` 與 `allowedUnits`，驗證整合測試涵蓋最少時數非最小單位倍數被拒、允許單位為空被拒
- [x] 5.2 確認報表的 `monthly.service.ts` 沿用更新後的 `leaveMinutesOnDay` 無行為變化，驗證報表整合測試全數通過

## 6. 前端語系與共用元件

- [x] 6.1 於 zh-TW 與 en 字典新增請假單位、最少時數、允許單位、休息時段起訖等字串與新錯誤代碼訊息，驗證語系一致性測試通過
- [x] 6.2 新增請假單位選擇元件（Radio.Group）與依單位切換輸入欄位的邏輯，驗證 `npm run typecheck --workspace @ams/web` 通過

## 7. 前端頁面

- [x] 7.1 改寫請假申請頁：先選假別與請假單位，整天／半天只選日期並顯示系統推導的起訖時間與時數，小時假的 `minuteStep` 取自假別的最小時數單位，驗證以三種單位各送出一張假單且時數與後端試算一致
- [x] 7.2 請假單位選項依假別的 `allowedUnits` 過濾，驗證選擇僅允許整天的假別時只出現整天選項
- [x] 7.3 於請假單列表與詳情顯示請假單位，驗證瀏覽兩種語系皆無未翻譯的鍵名
- [x] 7.4 班表管理頁改以時刻選擇器設定休息開始與結束（分鐘不限整點半點），驗證建立 08:00-16:40、休息 12:00-12:40 的班表後列表顯示單日應出勤 8 小時
- [x] 7.5 假別管理頁新增最少時數欄位、最小單位改為合法值選單、允許單位以多選呈現，驗證儲存後請假頁的單位選項與時間間隔隨之改變

## 8. 端對端驗證

- [x] 8.1 執行完整測試套件（shared 與 api 單元測試、api 整合測試、web 語系一致性測試），驗證全數通過
- [x] 8.2 以 08:00-16:40／休息 12:00-12:40 的班表實際走一遍：整天、上半天、下半天、小時假各送一張並核准，驗證四張單的時數分別為 480、240、240 與實際選取時數，且特休額度扣除相符
- [x] 8.3 驗證既有資料遷移無回歸：遷移前後查詢同一張既有假單與同一月份報表，確認時數與統計數字完全相同
- [x] 8.4 更新 README 中與班表休息設定、請假單位相關的說明，驗證依文件從零啟動後可依說明完成一次半天請假
