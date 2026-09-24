## 1. 共用型別與錯誤代碼

- [x] 1.1 `RequestType` 新增 `missing_punch`，並新增 `MissingPunchSide`（`clock_in` / `clock_out`）與 `MissingPunchTimeSource`（`manual` / `schedule`）列舉，驗證 `npm run build --workspace @ams/shared` 通過
- [x] 1.2 新增錯誤代碼 `missing_punch_deadline_exceeded`、`missing_punch_monthly_limit_exceeded`、`missing_punch_already_requested`、`punch_already_exists`、`missing_punch_date_not_workday`、`missing_punch_date_in_future`、`missing_punch_time_outside_shift`，並在 zh-TW 與 en 兩份 `errors.json` 都加上訊息，驗證前端語系一致性測試通過
- [x] 1.3 新增補卡單的 zod schema 與 DTO（建立、查詢、詳情、簽核歷程），驗證 shared 單元測試涵蓋側別、日期與時刻的格式限制。時刻是否必填取決於系統設定，schema 層無從得知，該項檢核與其驗證移至任務 4.4
- [x] 1.4 系統設定 schema 新增 `missingPunchDeadlineDays`、`missingPunchMonthlyLimit`、`missingPunchTimeSource` 三欄，驗證 shared 單元測試涵蓋 0 表示不限與非法值被拒

## 2. 資料庫結構與遷移

- [x] 2.1 `schema.prisma` 新增 `MissingPunchRequest` model、`AttendanceRecord.correctedByRequestId`、`SystemSettings` 三欄，驗證 `npm run prisma:generate` 成功
- [x] 2.2 以 `npm run prisma:new` 產生遷移，補上「未結案補卡單的部分唯一索引 `(user_id, work_date, side)`」與系統設定的預設值回填，驗證 `npm run prisma:deploy` 在既有資料的開發資料庫上成功
- [x] 2.3 於同一份 migration 插入 `missing_punch` 的預設簽核規則（1 關，不存在才插入），並同步更新 seed，驗證於全新資料庫執行 seed 後該規則存在

## 3. 簽核引擎的窮盡式分派

- [x] 3.1 新增 `assertNever` helper 與「依 requestType 載入單據」的查表函式，回傳統一的 `{ id, userId, status }` 形狀，驗證單元測試確認未知型別會拋錯
- [x] 3.2 將 `approval.service.ts` 的 4 處二元分派改為 `switch` + `assertNever`（載入單據、核准收尾、駁回收尾），驗證移除任一 case 後 `npm run typecheck` 會失敗
- [x] 3.3 將 `pending.service.ts` 的 2 處分派改為窮盡式並納入補卡單，驗證整合測試確認待簽清單同時含三種單據且補卡項目顯示補卡日期
- [x] 3.4 將 `notify.service.ts` 的通知組裝納入補卡單，驗證整合測試確認送出補卡申請後第一關簽核人收到通知
- [x] 3.5 執行既有的簽核與加班整合測試，驗證請假與加班的行為完全未變

## 4. 補卡申請的建立與規則檢核

- [x] 4.1 新增 `modules/attendance/missing-punch.service.ts` 的建立流程：日期為工作日且不晚於今日、該側無既有打卡、無未結案的重複申請，驗證整合測試涵蓋每條拒絕路徑與對應錯誤代碼
- [x] 4.2 實作補卡期限檢核（0 表示不限），驗證整合測試涵蓋期限內通過、逾期被拒且錯誤參數含期限天數
- [x] 4.3 實作每月次數上限檢核，次數以補卡日期所屬月份計算且含待簽核中的單，驗證整合測試涵蓋超限被拒、跨月不互相佔用、取消後可再送三種情境
- [x] 4.4 實作補卡時刻的兩種填寫方式：自行輸入時驗證時刻落在班次區間內，班表模式時由伺服端以 `scheduledWindow()` 填入並忽略請求中的時刻，驗證整合測試比對兩種模式產生的時刻
- [x] 4.5 送出後依簽核規則展開關卡，驗證整合測試確認未手動設定補卡規則時仍能以預設規則送單成功

## 5. 補卡核准的收尾與查詢

- [x] 5.1 實作 `finalizeMissingPunch()`：呼叫既有的 `adjustAttendance()` 寫入打卡並重判狀態，再將該出勤紀錄的 `correctedByRequestId` 指向該單，驗證整合測試確認缺卡日核准後狀態轉為正常且工時計入
- [x] 5.2 驗證補登時刻仍會被判定為遲到或早退，整合測試涵蓋「補登 09:30 上班（緩衝 10 分）→ 仍為遲到」
- [x] 5.3 實作駁回與取消：MUST NOT 寫入任何打卡紀錄，驗證整合測試確認該日狀態維持缺卡且出勤紀錄未被建立
- [x] 5.4 新增補卡申請的查詢路由（自己的清單、詳情含簽核歷程、管理者與主管的可視範圍），驗證整合測試涵蓋一般使用者查他人被拒
- [x] 5.5 新增補卡申請的路由至 `routes/index.ts`，驗證 `GET /api/health` 與既有路由不受影響

## 6. 報表

- [x] 6.1 月度報表摘要新增補卡次數（統計 `correctedByRequestId` 非空的日數），逐日明細新增是否經補卡，驗證整合測試確認補卡核准前後的缺卡日數與補卡次數變化正確
- [x] 6.2 部門報表支援依補卡次數排序，並將補卡次數納入 CSV 匯出欄位（zh-TW 與 en 標題皆需），驗證整合測試確認排序結果與匯出標題

## 7. 前端語系與頁面

- [x] 7.1 於 zh-TW 與 en 字典新增補卡單據、兩種補卡側、三項規則設定、報表欄位等字串，驗證語系一致性測試通過
- [x] 7.2 新增補卡申請頁：選日期與補卡側，依系統設定決定是否顯示時刻輸入，送出前顯示該月已用次數與剩餘次數，驗證以兩種填寫方式各送出一張申請
- [x] 7.3 新增補卡申請清單與詳情頁（含簽核歷程與取消），驗證瀏覽兩種語系皆無未翻譯的鍵名
- [x] 7.4 出勤紀錄頁的缺卡列新增「申請補卡」入口並帶入該日日期與缺少的那一側，驗證由該入口送出的申請日期與側別正確
- [x] 7.5 待簽核頁支援補卡類型的篩選與顯示，驗證補卡項目顯示補卡日期與申請人
- [x] 7.6 系統設定頁新增三項補卡規則，驗證修改後請假頁與補卡頁的行為即時改變
- [x] 7.7 報表頁顯示補卡次數欄位並支援排序，驗證與後端回應一致

## 8. 端對端驗證

- [x] 8.1 執行完整測試套件（shared 與 api 單元測試、api 整合測試、web 語系一致性測試），驗證全數通過
- [x] 8.2 實際走一遍：員工忘打下班卡 → 出勤頁顯示缺卡 → 申請補卡 → 主管核准 → 該日轉為正常且工時計入 → 月報補卡次數 +1、缺卡日數 −1
- [x] 8.3 驗證規則生效：將期限設為 1 天並嘗試補 5 天前的紀錄（應被拒並提示洽管理者）、將每月上限設為 1 並送第 2 張（應被拒）、管理者對同一日直接補登（應成功不受限）
- [x] 8.4 驗證既有功能無回歸：請假與加班的送出、簽核、待簽清單與通知行為與變更前相同
- [x] 8.5 更新 README 與 CLAUDE.md 中與補卡規則、單據類型相關的說明，驗證依文件可完成一次補卡申請
