## Context

見 proposal.md「Why」。技術面的關鍵約束：

- `approval_steps` 以 `requestType + requestId` 多型指向單據，資料模型本身已可容納第三型。
- 但**服務層是二元分派**。以下位置全部以 `requestType === LEAVE ? 請假 : 加班` 的三元運算或
  if/else 撰寫，沒有 default 分支：
  - `approval.service.ts`：`loadActiveStep()` 載入單據、核准收尾、駁回收尾（共 4 處）
  - `pending.service.ts`：待簽清單的批次載入與逐筆組裝（共 2 處）
  - `notify.service.ts`：通知內容組裝（1 處）
  新增 `missing_punch` 後，這些位置會把補卡單當成加班單，去 `overtimeRequest` 表查一個
  不存在的 id 而回傳 404，或更糟地對錯誤的資料表寫入。
- `adjustAttendance()`（`attendance.service.ts`）已完成「寫入打卡 → 稽核 → 重新判定狀態」的
  完整流程，補卡核准的收尾可以直接重用，不必另寫一套。
- `attendance_records` 目前只有 `isManuallyAdjusted` 一個來源標記。

## Goals / Non-Goals

**Goals:**

- 補卡單完整融入既有簽核流程：待簽清單、批次核准、代理簽核、通知一律比照請假與加班。
- 讓「新增單據類型時漏改分支」在編譯期就被抓到，而不是等到執行期查錯表。
- 三項規則的檢核集中在單一處，且與管理者補登的路徑明確分離。
- 重用 `adjustAttendance()` 的寫入與重判邏輯，避免出現第二套打卡寫入路徑。

**Non-Goals:**

- 不重構請假與加班既有的收尾邏輯，只把分派方式改為窮盡式。
- 不把 `adjustAttendance()` 改成泛用的「出勤異動」抽象層；補卡只是它的一個呼叫端。
- 不在本次引入補卡次數的懲處或提醒機制。

## Decisions

### D1：`missing_punch_requests` 獨立資料表，不塞進 `attendance_records`

補卡是一張有生命週期（待簽核／已核准／已駁回／已取消）的單據，與出勤紀錄的
「每人每日一列」語意不同。塞進 `attendance_records` 會讓同一列同時承載事實與申請狀態，
而且一日兩側各一張單時無處安放。

欄位：申請人、補卡日期（date）、`side`（`clock_in` / `clock_out`）、補登時刻（timestamptz）、
原因、狀態、closedAt / closeReason，與請假、加班的單據結構一致。

以 `(userId, workDate, side)` 對「未結案」的單建立部分唯一索引，
在資料庫層擋掉重複申請，而非只靠應用層檢查。

**替代方案**：沿用 `attendance_records` 加上 `pendingClockInAt` 等欄位。否決，理由如上。

### D2：`RequestType` 的分派改為窮盡式，由型別系統把關

把二元三元運算改為 `switch`，並在 `default` 分支放一個
`assertNever(x: never)` 的 helper。日後再新增第四種單據型別時，
任何漏改的 `switch` 都會在 `npm run typecheck` 失敗，而不是在執行期查錯資料表。

`loadActiveStep()` 另外需要一個「依類型載入單據」的查表函式，
回傳統一的 `{ id, userId, status }` 形狀，讓核准／駁回的共通流程不必知道實際型別。

**替代方案**：在每個分支點加 `if (type === MISSING_PUNCH)`。否決，這正是目前的問題——
沒有任何機制保證下次新增型別時不會再漏掉一處。

### D3：補卡核准的收尾呼叫 `adjustAttendance()`，但標記為補卡來源

`finalizeMissingPunch()` 以申請內容呼叫既有的 `adjustAttendance()`，
取得「寫入 → 稽核 → 重判狀態」的完整行為，再把該筆出勤紀錄標記為經補卡。

`attendance_records` 新增 `correctedByRequestId`（可為 null，指向補卡單）而非布林旗標：
既能區分來源，也能從出勤紀錄追回是哪一張單造成的，報表統計補卡次數時直接數這個欄位非空的日數。
`isManuallyAdjusted` 保持原意（管理者直接補登），兩者互不影響。

**替代方案**：新增 `isCorrectedByRequest` 布林欄位。否決，追不回來源單據，
而且報表要再查一次補卡表才能對應。

### D4：三項規則檢核只套用在「員工自助」的建立路徑

規則檢核寫在 `missing-punch.service.ts` 的 `createMissingPunchRequest()` 內，
`adjustAttendance()` 完全不碰。兩條路徑在程式上就是分開的，
不需要用旗標參數去關閉檢核——旗標容易在某次重構後被預設成錯誤的值。

次數統計以補卡日期所屬月份為範圍，計入狀態為待簽核與已核准的單：

```
count(status IN (pending, approved) AND workDate BETWEEN 月初 AND 月底)
```

月份邊界以 `toBusinessDate()` 取得的業務日期計算，不用 UTC 月份。

### D5：「只能套用班表時刻」時由伺服端填入時刻

前端在此模式下不顯示時刻輸入，伺服端則忽略請求中的時刻欄位，
改以 `scheduledWindow(workDate, schedule)` 取得該日的上班或下班時刻。
伺服端忽略而非拒絕，是因為前端可能因快取而仍送出舊欄位；
但 schema 層仍會擋掉「自行輸入模式下未提供時刻」的情況。

補卡時刻 MUST 落在該日班次區間內（允許等於上下班時刻），避免補一個離譜的時間。

### D6：補卡單的預設簽核規則由 seed 建立

`expandApprovalSteps()` 找不到規則會拋 `NOT_FOUND`，因此 seed 必須為
`missing_punch` 建立一條 `isDefault: true` 的規則（1 關，即直屬主管）。
既有環境靠 migration 補一筆，否則升級後第一張補卡單就會送不出去。

## Risks / Trade-offs

- **[漏改二元分派導致補卡單被當成加班單]** → D2 的 `assertNever` 讓漏改在型別檢查階段就失敗；
  另補一個整合測試：核准補卡單後確認 `overtime_requests` 與 `leave_requests` 筆數未變。
- **[既有環境缺少 missing_punch 的預設簽核規則]** → migration 內插入該規則，
  並在整合測試中涵蓋「未手動設定任何補卡規則時仍能送單」。
- **[併發送出兩張同日同側的補卡單]** → 應用層檢查之外，以部分唯一索引在資料庫層擋下。
- **[次數上限被待簽核單佔用後，使用者取消該單卻沒有釋放額度]** → 取消與駁回都會把狀態
  改為非 pending／approved，計數查詢自然排除；整合測試涵蓋「取消後可再送」。
- **[補卡寫入與管理者補登同時發生]** → 兩者都在 `adjustAttendance()` 的交易內以
  `userId_workDate` 唯一鍵 upsert，後者覆蓋前者並各自留下稽核紀錄，不會產生重複列。

## Migration Plan

1. 單一 migration：
   - 建立 `missing_punch_requests` 與其索引（含未結案的部分唯一索引）。
   - `attendance_records` 新增 `corrected_by_request_id`（nullable，外鍵指向補卡單，`ON DELETE SET NULL`）。
   - `system_settings` 新增三欄，預設值：期限 7 天、每月上限 3 次、填寫方式為自行輸入。
     既有單列一併回填這些預設值。
   - 插入 `missing_punch` 的預設簽核規則（1 關），若不存在才插入。
2. seed 同步加入上述預設規則與設定值，使全新環境與升級後的環境一致。
3. 回滾：新增欄位與資料表為可逆操作，移除即可；既有出勤與簽核資料不受影響。
