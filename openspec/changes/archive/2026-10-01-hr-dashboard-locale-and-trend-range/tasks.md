## 1. 趨勢的獨立區間

- [x] 1.1 在 `HrDashboardPage.tsx` 加入 `trendRange(interval)`：依月回傳近 12 個月、依年回傳近 5 年，
      `to` 一律為今日，全部以 `dayjs` 計算（與頁面既有的 `presetRange` 同一套）。
      加一個單元測試斷言兩種 interval 的起訖與長度，並斷言 `to` 為今日
- [x] 1.2 趨勢改用自己的 `useQuery`，query key 含 `trendRange` 的結果而非頁面期間；
      頁面期間那次查詢只供人力指標使用。以瀏覽器驗證：切換上方期間時，
      網路面板不應出現第二次趨勢查詢，且圖上的資料點不變
- [x] 1.3 月／年切換時同時切換區間長度（月→近 12 個月、年→近 5 年）；
      在瀏覽器確認切到年之後資料點改為年末值且涵蓋 5 年
- [x] 1.4 在趨勢標題旁標示所涵蓋的區間（走語系字典，兩份都加鍵）；
      以瀏覽器確認該標示與頂端期間列在視覺上分屬兩處、不會被讀成同一個範圍

## 1b. 人力端點的期間上限（實作時才發現，見 design.md 決策五）

- [x] 1b.1 `packages/shared` 新增 `DASHBOARD_MAX_WORKFORCE_RANGE_DAYS`，`exceedsMaxRange()` 接受上限參數；
      `resolvePeriod()` 一併接受上限參數，預設維持 366
- [x] 1b.2 新增 `loadWorkforceUsers()`：只查使用者，不載入出勤紀錄／行事曆／假單。
      `buildWorkforce()` 的參數由 `DashboardData` 改為 `DashboardUser[]`，讓它不可能再觸及逐日資料
- [x] 1b.3 人力路由改用新的上限與載入函式；以整合測試斷言人力接受 5 年、出勤同區間仍回 400，
      並斷言放寬後仍有上限

## 2. 資料點不足的呈現

- [x] 2.1 確認既有的「少於兩點改以陳述句呈現」仍成立，並補上資料點不足的原因說明
      （現行文案只說了人數與月份）。文案走字典，兩份都加
- [x] 2.2 以不足 12 個月資料的情境驗證：可用資料點為 1 時顯示陳述句、為 2 以上時正常繪線。
      可暫時改 `trendRange` 的長度或用新建組織的資料重現

## 3. 中文化

- [x] 3.1 把 `apps/web/src/i18n/locales/zh-TW/dashboard.json` 的**每個值**換成中文，
      鍵一個都不加不減，`en` 完全不動。術語依 design.md 的對照表
      （Attrition Rate → 離職率、Avg Tenure → 平均年資、Headcount → 人數…）
- [x] 3.2 執行 `npm test --workspace @ams/web`，確認 `consistency.test.ts` 的鍵集合比對仍通過
- [x] 3.3 逐一檢視不該被翻譯的值：班別代碼 A／B／C／G／G1、部門名稱、使用者輸入內容，
      確認它們不在字典裡也沒有被動到

## 4. 中文版面驗證

- [x] 4.1 在中文語系下重看整頁：人力橫幅的四欄、名冊的標籤欄、例外行的三段式排版。
      中文字寬與英文不同，這些欄寬當初只以英文驗證過——以瀏覽器量測有無截斷或換行
- [x] 4.2 在 390px 寬度下重看中文版，確認沒有橫向溢出（英文版已驗證過，中文需重驗）
- [x] 4.3 執行 `npm run check:contrast --workspace @ams/web`，確認中文化後對比仍全部達標

## 5. 端對端驗證

- [x] 5.1 以管理者帳號實際走一遍：中文介面下把期間改為上個月，確認出勤與人力指標重算、
      趨勢的資料點與區間標示皆不變；再切換語系為英文，確認文字切換而數值不變
- [x] 5.2 執行 `npm run typecheck`、`npm run lint`、`npm run format:check`、`npm test` 與
      `npm run test:integration`，全部通過
- [x] 5.3 執行 `openspec validate --strict hr-dashboard-locale-and-trend-range`，確認規格與實作一致後
      再交付審閱
