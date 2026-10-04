---
version: 1
slug: "src-pages-admin-orgtreepanel-tsx"
primary_target: "src/pages/admin/OrgTreePanel.tsx"
related_targets: ["src/pages/admin/DepartmentsPage.tsx","src/api/departments.ts"]
---

## Direction contract

THESIS: 組織的形狀是一張**有深度刻度的剖面**，不是一份縮排清單。這一頁拒絕企業後台的預設排法——可展開的縮排樹、每列尾隨一排藍色文字連結——因為縮排把「第五層」表達成一段空白，而空白無法比較。層級在這裡是帶刻度的水平帶，可以橫向比寬度、縱向數深度。

OWN-WORLD: 值更簿既有世界，不新增任何 token。紙 `#e8e6e0`、墨 `#1d2b3a`、線 `#c3bfb5`、凹紙 `#dedbd3`。零圓角、零陰影、無卡片、無垂直分欄線。節點不是方盒，是壓在一條 rule 上的兩行字：部門名（head/600）與主管名（record/ink-soft）。連線是 1px 直角墨線。全頁無分類色盤，墨只編碼結構。

STORY: 管理者開啟這一頁是為了**盤點**——看清楚組織現在長什麼樣、哪一層特別臃腫、哪一支特別深、誰還沒有主管。滑過任一部門，他立刻看到那一條完整的指揮鏈；需要調整時直接把節點拖到新的上層，不必離開這張圖。

FIRST VIEWPORT: 左緣 76px 的深度標尺（窄螢幕 56px），刻著第一層到第六層，每層一道貫穿全寬的 rule（第一層為 rule-strong）。右側是層帶，部門依其父分叢排列，同父的孩子黏成一叢、叢間留一個 gutter。父子以 1px 直角墨線相連。主要動作是**滑過**（不是點擊）：游標所在節點到根的整條血脈轉為實墨，其餘全頁線條降為 25% 不透明。已停用的部門不出現在這張圖上。

FORM: 吃水線剖面（測深圖）。排序清單第 3 位，seed key `a4d17cce`，dealt indices 3, 7, 5。

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
