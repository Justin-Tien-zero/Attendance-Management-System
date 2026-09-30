---
version: 1
slug: "src-pages-dashboard-hrdashboardpage-tsx"
primary_target: "src/pages/dashboard/HrDashboardPage.tsx"
related_targets: ["src/api/dashboard.ts"]
---

## Scope

`/hr-dashboard`，僅管理者與主管可見。視覺模式 **Operate**：可掃視性、一致性與真實使用情境優先於表現力。
世界沿用既有的值更簿（DESIGN.md），本回合不動視覺系統，只決定這一頁的構成。

## Audience and job

辦公室裡的主管與 HR，在自己的電腦上、單次停留久、會反覆比對數字。

這一頁存在的理由只有一個：**找出出勤異常落在哪一組**，然後鑽進逐日明細查證。
人力指標（在職、離職、離職率、年資、成長趨勢、性別與部門組成）是背景，不是主角。

兩件使用者要求、但被既有規格擋下而未實作的事，記在這裡以免日後誤讀為未兌現的承諾：

- **語言維持全英文。** `openspec/specs/hr-dashboard/spec.md` 的「儀表板的介面語言」要求本頁文字
  SHALL 全數為英文，不論使用者語系，且有對應 scenario。文字仍全數走語系字典（兩份填相同英文值），
  改為雙語需先開 OpenSpec change。版面仍以同時容納中文與拉丁字寬為前提設計，屆時只需改字典的值。
- **人力趨勢跟著頁面期間走。** 同檔的「統計期間」要求同一頁上的所有指標、圖表與下鑽明細
  MUST 使用同一組期間。因此趨勢無法自走 12 個月；期間僅涵蓋單一區間時改以帳冊列陳述該期人數，
  不畫一條畫不出來的線。改為獨立區間需先開 OpenSpec change。

## Direction contract

THESIS: 這一頁先說出哪裡壞了，再讓人查證。它拒絕的是儀表板的類別預設——等距並排、每格一樣重的 KPI 卡陣列，讓讀者自己從十二個等重的方塊裡找出哪個該擔心。例外先行，名冊在後。

OWN-WORLD: 值更簿的紙與墨。兩種紙（`paper` `#e8e6e0`／`paper-sunk` `#dedbd3`）、一種墨（`ink` `#1d2b3a`，柔階 `ink-soft` `#5a6473`）、劃線分三級（`rule` `#c3bfb5`／`rule-strong` 墨色）。零圓角、零陰影、分隔一律靠水平劃線。**沒有分類色盤**：部門與班別是量值比較不是身分辨識，位置與排序已編碼大小，全部用同一種墨。`alert` `#b02f24` 是整頁唯一的第二種墨，只標記低於基準者；`brass` `#9a7b3f` 只用於大字級。數字一律 `tabular-nums lining-nums`。

STORY: 讀者進來，先在一條薄橫幅上確認人力規模沒有異狀；接著讀到本期低於基準的組別被逐條寫成句子，每條說出低於基準幾個百分點、缺了幾個工作日；他點進其中一條，看到那一組的逐日明細，確認是單日事件還是持續惡化；下半頁的完整名冊讓他把這幾條放回全體脈絡裡查證。離開時他知道該找誰談。

FIRST VIEWPORT: 頂端一條期間列（起訖日 ＋ 四個常用區間），其下一條薄的人力橫幅，四個數字以 `t-record` 字級橫向排開、標籤在上值在下，整條高度不超過一個標題。主體自視窗上緣三分之一處開始：左側八欄是「本期例外」，每筆例外是一行可讀的句子而非一張卡，沿水平劃線排列，低於基準的幅度以警示墨的數字直接寫出；右側四欄是出勤率總覽，一個大字級讀數加上其分母的組成。主要動作（鑽入逐日明細）落在每一筆例外的右緣，永遠在同一條垂直線上。

FORM: 例外報告（Exception Report）。我的排序清單第 6 位，由骰子指派領頭；seed key `fa458134`。吸收自被判 declined 的機場指標系統挑戰者的一項紀律：每個決策點同時給方向與距離——每筆例外不只說「這裡不對」，而是說低於基準多少、下一步該看哪一組。

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

## Unresolved

- 「低於基準」的基準值目前取全體出勤率；是否改為可設定的門檻，待實際使用後再定。
- 無障礙目標等級全案未定（PRODUCT.md 記載），本頁沿用既有做法，不自行假設等級。
