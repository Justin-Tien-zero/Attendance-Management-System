---
name: 值更簿 The Watch Bill
description: 以航海值更表為原型的出缺勤介面世界——兩種紙、一種墨、分隔只靠劃線。
colors:
  paper: "#e8e6e0"
  paper-sunk: "#dedbd3"
  ink: "#1d2b3a"
  ink-pressed: "#0f1a26"
  ink-soft: "#5a6473"
  rule: "#c3bfb5"
  rule-strong: "#1d2b3a"
  deck: "#17202e"
  deck-raised: "#1f2a3a"
  deck-ink: "#e8e6e0"
  deck-ink-soft: "#9aa8bb"
  deck-rule: "#2e3c50"
  alert: "#b02f24"
  alert-on-deck: "#e8705f"
  brass: "#9a7b3f"
  brass-on-deck: "#c9a24f"
  chart-ink-faint: "#b3b8c0"
typography:
  mast:
    fontFamily: "Archivo, Noto Sans TC, sans-serif"
    fontSize: "clamp(2rem, 4vw, 3.25rem)"
    fontWeight: 700
    lineHeight: 1.05
    letterSpacing: "-0.03em"
  readout:
    fontFamily: "Archivo, Noto Sans TC, sans-serif"
    fontSize: "3.25rem"
    fontWeight: 600
    lineHeight: 0.95
    letterSpacing: "-0.03em"
    fontFeature: "tabular-nums lining-nums"
  title:
    fontFamily: "Archivo, Noto Sans TC, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 700
    letterSpacing: "-0.02em"
  head:
    fontFamily: "Archivo, Noto Sans TC, sans-serif"
    fontSize: "1.0625rem"
    fontWeight: 600
    letterSpacing: "normal"
  body:
    fontFamily: "Archivo, Noto Sans TC, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 400
    letterSpacing: "normal"
    fontFeature: "tabular-nums lining-nums"
  record:
    fontFamily: "Archivo, Noto Sans TC, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 400
    letterSpacing: "normal"
  label:
    fontFamily: "Archivo, Noto Sans TC, sans-serif"
    fontSize: "0.6875rem"
    fontWeight: 600
    letterSpacing: "0.08em"
  imprint:
    fontFamily: "Archivo, Noto Sans TC, sans-serif"
    fontSize: "0.625rem"
    fontWeight: 400
    letterSpacing: "0.18em"
rounded:
  none: "0"
spacing:
  u: "4px"
  x2: "8px"
  x3: "12px"
  x4: "16px"
  x5: "20px"
  gutter: "24px"
  x7: "28px"
  x8: "32px"
  x9: "36px"
  x12: "48px"
  row-hr: "4.5rem"
components:
  stamp:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
    rounded: "{rounded.none}"
    padding: "20px"
    size: "240px"
  stamp-hover:
    backgroundColor: "{colors.ink-pressed}"
    textColor: "{colors.paper}"
  stamp-closed:
    backgroundColor: "transparent"
    textColor: "{colors.brass}"
    rounded: "{rounded.none}"
    size: "240px"
  button-primary:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
    rounded: "{rounded.none}"
  button-primary-disabled:
    backgroundColor: "transparent"
    textColor: "{colors.ink-soft}"
    rounded: "{rounded.none}"
  button-default:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    rounded: "{rounded.none}"
  spine-link:
    backgroundColor: "transparent"
    textColor: "{colors.deck-ink}"
    typography: "{typography.record}"
    padding: "10px 20px"
  spine-link-hover:
    backgroundColor: "{colors.deck-raised}"
    textColor: "{colors.deck-ink}"
  spine-link-active:
    backgroundColor: "{colors.deck-ink}"
    textColor: "{colors.deck}"
  spine-badge:
    backgroundColor: "{colors.deck-ink}"
    textColor: "{colors.deck}"
    rounded: "{rounded.none}"
    padding: "0 5px"
    height: "18px"
  table-header-cell:
    backgroundColor: "transparent"
    textColor: "{colors.ink-soft}"
    typography: "{typography.label}"
    padding: "8px 0"
  table-row-hover:
    backgroundColor: "{colors.paper-sunk}"
    textColor: "{colors.ink}"
  row-selected:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
  tag:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    rounded: "{rounded.none}"
    padding: "0 6px"
    typography: "{typography.record}"
  tag-alert:
    backgroundColor: "transparent"
    textColor: "{colors.alert}"
    rounded: "{rounded.none}"
  input:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    rounded: "{rounded.none}"
  sign-row:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.none}"
    height: "3rem"
  message-notice:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
    rounded: "{rounded.none}"
    padding: "8px 16px"
    typography: "{typography.record}"
  exception-line:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    rounded: "{rounded.none}"
    height: "{spacing.row-hr}"
    padding: "12px 0"
  exception-line-hover:
    backgroundColor: "{colors.paper-sunk}"
    textColor: "{colors.ink}"
  register-row:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    typography: "{typography.record}"
    rounded: "{rounded.none}"
    padding: "8px 0"
  register-row-hover:
    backgroundColor: "{colors.paper-sunk}"
    textColor: "{colors.ink}"
  link-button:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
  link-button-hover:
    backgroundColor: "transparent"
    textColor: "{colors.alert}"
  chart-tooltip:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
    rounded: "{rounded.none}"
    typography: "{typography.record}"
  org-node:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    typography: "{typography.head}"
    rounded: "{rounded.none}"
    height: "84px"
    width: "188px"
  org-node-dragging:
    backgroundColor: "{colors.paper-sunk}"
    textColor: "{colors.ink}"
  org-node-drop:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
    rounded: "{rounded.none}"
  org-level-tick:
    backgroundColor: "transparent"
    textColor: "{colors.ink-soft}"
    typography: "{typography.label}"
---

# Design System: 值更簿 The Watch Bill

## Overview

**Creative North Star: 「值更簿 / The Watch Bill」**

輪班制度的原型不是打卡鐘，是航海的值更表：四小時一更、鐘響交接、每一筆時刻都有人簽名負責。整個介面就是那本簿子。它有兩種材料——深海軍藍的油布裝訂（書邊導覽與打卡甲板，現場站著操作的表面）包住冷白的帳冊內頁（辦公室久坐、密集比對的表面）。兩種紙共用同一支筆：藍黑的墨。

分隔一律靠劃線。沒有卡片、沒有陰影、沒有圓角（`--radius: 0`）。密度偏高而克制：資訊靠水平欄線與紙的層次差分層，不靠容器堆疊。數字一律等寬對齊（`tabular-nums lining-nums`），因為這是帳冊，欄位要對得起來。狀態以整列反白表達，不引入第二種顏色。

**本世界的實際涵蓋範圍**：應用外殼與書邊導覽、登入畫面、首頁的打卡跨頁、出勤紀錄／請假／待簽核的容器與標題處理，以及人力儀表板 `/hr-dashboard`，是以本系統的元件與樣式直接寫成的。人力儀表板是本世界第一個承載圖表的表面，因此也是「資料視覺化在這個世界長什麼樣」的施作依據。`/admin/departments` 的**組織樹模式（組織剖面圖）**是第二個直接寫成的管理後台表面，也是本世界第一張承載**結構**而非數值的圖。其餘管理後台頁面（含同一頁的清單模式）**未改寫**，它們只經由 `src/app/Providers.tsx` 的 Ant Design token 繼承這個世界的紙、墨、線與零圓角——那是 token 層級的繼承，不是本系統的完整施作。撰寫新的管理頁時應主動補上帳冊語彙，不要以為 token 已經做完。

已明確拒絕的方向：企業後台的預設排列（白卡片浮在灰底、圓角、陰影、藍色主色）；以及**紙紋、油布織理與紅色邊線這類表面材質**——這套建置原本的弱點是結構承諾不足，答案是格線與簽收表這類結構，不是材質。再往表面加紋理，是唯一可能觸犯使用者失敗條件「太花俏、不像工作工具」的動作。

**Key Characteristics:**
- 兩種紙、一支墨：深色甲板 `#17202e` 與帳冊紙 `#e8e6e0`，墨為 `#1d2b3a`
- 分隔只有水平劃線與紙的層次差；零圓角、零陰影
- 全系統唯一的警示色，且用途被枚舉
- 黃銅每頁至多出現一次，只在「本更已結」
- 數字等寬、先畫線再填值
- 圖示全為自繪 1.5px 筆畫 SVG，不用圖示字型、不用文字符號
- 圖表不用分類色盤：墨只編碼量值，身分交給位置、排序與直接標籤
- 層級與結構以帶刻度的水平帶與共用的線表達，不用縮排、不用方盒

## Colors

一支墨、兩種紙，加上兩個被嚴格配額的記號色；其餘一律無彩度。

### Primary
- **藍黑墨 Ink**（`#1d2b3a`）：內文、標題、表格值、主要按鈕底、戳記塊底、整列反白的底色、焦點外框、選取色與游標色。同一個值也擔任帳冊的**粗劃線** `rule-strong`（欄頭下緣、書溝、簽收表的線）——這個世界的「重線」不是更深的灰，就是墨本身。
- **壓下的墨 Ink Pressed**（`#0f1a26`）：戳記塊 hover 時的底色，唯一比墨更深的值。

### Secondary
- **油布深藍 Deck**（`#17202e`）：書邊導覽、登入封面、首頁左頁的甲板。現場站著看的那一面。
- **抬起的油布 Deck Raised**（`#1f2a3a`）：書邊項目 hover 的底，唯一的深色面互動回饋。
- **甲板墨 Deck Ink**（`#e8e6e0`）／**甲板柔階 Deck Ink Soft**（`#9aa8bb`）／**甲板線 Deck Rule**（`#2e3c50`）：深色面的字、次要字與劃線，與淺色面一一對位。

### Tertiary（記號色，配額受限）
- **警示紅 Alert**（`#b02f24`）：全系統唯一的警示色。方向合約寫的是 `#c4362a`，實測在帳冊紙 `#e8e6e0` 上僅 4.34:1，未達內文 4.5:1，因此調深為 5.2:1。**這是無障礙修正，不是換色，不得還原。**
- **甲板上的警示 Alert on Deck**（`#e8705f`）：同一記號在油布深藍上的對應值。
- **黃銅 Brass**（`#9a7b3f`）／**甲板黃銅 Brass on Deck**（`#c9a24f`）：只出現在「本更已結」。它僅通過大字級對比標準，**不得承載內文**——戳記結案後的編號小字因此改用 `ink-soft`，這是規則產生的實際後果，不是疏漏。

### Neutral
- **帳冊紙 Paper**（`#e8e6e0`）：內頁底色、深色面上的字色。
- **凹下的紙 Paper Sunk**（`#dedbd3`）：表格列 hover、欄頭底、以及釘在右緣的欄位——**紙的層次差是本世界取代邊界與陰影的手段**。
- **墨的柔階 Ink Soft**（`#5a6473`）：次要文字、欄名、說明。自前景色調出而非中性灰（對比 4.81:1）。
- **帳冊線 Rule**（`#c3bfb5`）：一般劃線、輸入框邊、捲軸。
- **圖表的淡墨端 Chart Ink Faint**（`#b3b8c0`）：環圈墨階的淺端終點，切片由墨（`ink`）到此值依大小連續內插。它是**量值刻度的一端，不是一個身分色**，也**不承載任何文字**——在帳冊紙上只有約 1.9:1。固定四階會讓第四名之後的切片全部同色（13 個部門有 10 個共用一塊），所以是連續內插而非分級。

### Named Rules

**The One Alert Rule.** 全系統只有一個警示色，用途枚舉為三種：**逾期、駁回、缺卡**。加上建置中發現的第四種約定：**落在班次區間外的打卡**（早到、晚退、跨日班的例外）只能釘在刻度邊界上，位置無法如實表達，因此該墨點與其時刻一律印為警示色，避免邊界位置被讀成「準時」。第五種由人力儀表板加入：**低於整體基準達門檻（3 個百分點）以上的分組**——例外行的差距數字與名冊列的長條。門檻不是「低於平均」（那是分佈的下半部，半數組別必然入列，低 0.1 點與低 25 點會印成同一種警示墨），而是一個印在頁面上、讀者看得到的差距值。這五種以外的任何狀態都不得見紅。組織剖面的「主管待補」就是這條規則的反面施作：缺主管是**還沒填**而不是異常，它以 `ink-soft` 的一道待填空線呈現，沒有成為第六種用途。

**The Brass Once Rule.** 黃銅每頁至多出現一次，且只在「本更已結」：戳記的外框與簽收表的劃線。它不是第二主色，也不是「成功」色。它永遠不碰內文。

**The Tally Not Alarm Rule.** 待簽件數是待辦，不是異常。它用反白的墨塊（`deck-ink` 底、`deck` 字），不是紅色徽章。

**The No Categorical Palette Rule.** **這個世界沒有、也不可能有分類色盤。** 這不是偏好而是量測結果：以本世界的墨在帳冊紙上做出的明度階，送進色盤驗證器時 CVD 分離度通過，但 **chroma floor 直接判定「reads gray」**——因為世界本身就是無彩度的承諾。結論已經施作在 `/hr-dashboard`：**墨只編碼量值**（大小、比例、長短），**身分一律由位置、排序與直接標籤承擔**。環圈的切片依大小遞減排序、以紙色間隙分開，名稱與人數寫在旁邊的排序清單上；驗證器對對比 WARN 給的緩解手段（看得見的標籤或表格檢視），就是那份清單。`--alert` 是唯一被保留的狀態墨。新增任何圖表時不要自創一組色相——那是這頁改版前的作法，也是它最明顯的外來語彙。

**The Own Ground Own Ink Rule.** **任何自帶底色的表面，必須自己指明文字色，不得繼承。** 這個世界的 palette token 高度重複使用（`ink` 同時是文字色、序列色與提示框底色；`paper` 同時是紙與深色面的字），所以「繼承來的預設文字色」很容易正好等於自己的底色。此類失敗在本專案發生兩次：AntD 的提示墨牌曾把 `#e8e6e0` 印在 `#e8e6e0` 上；Recharts 的提示框預設讓項目文字吃序列色，而序列色就是墨、提示框底也是墨，於是整塊提示框成為一團看不出字的墨。兩處都以明寫文字色修好：`itemStyle` 用 `paper`、`labelStyle` 用 `deck-ink-soft`，最深切片實測 `#e8e6e0` on `#1d2b3a` 為 11.53:1。**新元件若自帶底色，必須在同一處寫出它的文字色，並實測。**

## Typography

**Display / Body / Label Font:** Archivo（拉丁字與數字）+ Noto Sans TC（中文），單一家族擔任全部角色。
**Fallback:** `sans-serif`。

**Character:** Archivo 是方正、字腔開、數字站得直的無襯線；配上自帶的 Noto Sans TC，讀起來像印在表單上的字，不像品牌字。兩者**皆自行裝載**（`public/fonts/`），不依賴系統安裝的字體——自有世界的顯示字不該是平台預設。

### Hierarchy
- **Mast**（700，`clamp(2rem, 4vw, 3.25rem)`，line-height 1.05，`-0.03em`）：登入封面上壓印的書名，最寬 14ch。
- **Readout**（600，3.25rem，line-height 0.95）：首頁的日期／時刻讀數，帳冊上手寫的那個數字。
- **Title**（700，1.5rem，`-0.02em`）：頁標題。上方留白（28px）多於下方（12px）——標題屬於它下面那一段。
- **Head**（600，1.0625rem）：段標題、簽收表與邊欄條目的值、書名頁眉。
- **Body**（400，0.9375rem）：內文預設。
- **Record**（400，0.8125rem）：帳冊列、書邊項目、標籤註記、分頁籤。清單頁的主要尺寸。
- **Label**（600，0.6875rem，`0.08em`，大寫）：欄名與壓印小字。窄螢幕由 `data-label` 帶出貼在值的左側。
- **Imprint**（400，0.625rem，`0.18em`）：戳記上緣的編號行。

### Named Rules

**The Tabular Rule.** `font-variant-numeric: tabular-nums lining-nums` 設在 `body` 上，全站繼承。任何顯示數字的新元件都不得關掉它。

**The Self-Hosted Face Rule.** 顯示字一律自行裝載。**字體 CSS 刻意不進 bundle**：210 條 `@font-face` 位於 `public/fonts/noto-tc.css`，由 `index.html` 直接連結。它永遠不變而應用的 CSS 每次部署都變；把它內聯會在現場終端前面擋上 216 KB 的 render-blocking 樣式表，而那台終端的全部工作是三秒內打完卡。主樣式表因此為 21.10 KB。**不要把它合併進來。**

## Layout

外殼是 `232px` 的書邊加上 `minmax(0, 1fr)` 的內頁（`.wb-shell`）。書邊 sticky、滿版高、自身捲動。**沒有頂部導覽列**：導覽是左緣一條窄的書邊標籤。

間距以 `--u: 4px` 為單位，實際落在 4／8／10／12／16／20／24／28／32／36／48 的倍數上。內頁留白桌機 32px × 36px，窄螢幕降為 20px。

首頁是一個攤開的跨頁（`.wb-spread`）：左頁 58% 為甲板（垂直時間刻度），右頁 42% 為簽名欄，比例由 `58fr / 42fr` 定死。跨頁上緣以粗線封口，最小高度扣掉頁面留白與標題，撐滿剩餘視窗高——兩頁等高，空白格線一路排到頁底。

**斷點 1024px**（外殼與清單）：書邊收成頂部可展開標籤，跨頁改為單欄，表格改為逐列的帳冊條目（欄名貼在值的左側，動作永遠看得到）。**斷點 900px**（登入）：封面與第一頁改為上下堆疊。

人力儀表板的骨架是三段可掃視的列陣，不是 KPI 方塊陣列：期間列（粗線收尾）→ 薄的人力橫幅（四欄、值壓在 `record` 字級，整條高度不超過一個標題）→ 主體 `2fr / 1fr`（左例外、右總覽）→ 名冊 `2fr / 1fr / 1fr` → 組成 `1fr / 1fr`。欄距為 `calc(var(--u) * 10)`（40px），段與段之間以粗劃線分隔。列高由 `--hr-row: 4.5rem` 宣告一次，例外行與空白格線共用。

**斷點 1280px**：三欄名冊收為兩欄。**斷點 1024px**（沿用外殼的斷點）：主體與名冊改為單欄、人力橫幅收為兩欄、名冊的名目欄由 7rem 縮為 6rem。**斷點 640px**：期間列改為單欄堆疊並讓區間標籤折行——四個預設區間的 min-content 約 381px，flex item 不會縮到 min-content 以下，橫向捲動會把第四個區間切成「This y」且沒有任何捲動提示，而選期間是這一頁的第一個動作，不能藏。同一個斷點下空白格線欄收起（單欄時它下面沒有需要對齊的鄰欄）。

組織剖面圖（`/admin/departments` 組織樹模式）的骨架是**層帶**：左緣 76px 的深度標尺（窄螢幕 56px）逐層標出「第 N 層」，右側每層一道貫穿全寬的劃線，層距 156px，節點固定 188×84px、水平間距 20px，同父的子節點黏成一叢、叢與叢之間多留 28px。配位以葉節點為基準，父節點壓在其子的中點，因此「哪一叢是誰的」看位置就知道，不必讀線。

**這個結構接受橫向溢出，而且那是已知的代價**：最寬的一層決定整張圖的寬度。緩解不是把它縮起來，是讓溢出被看見與被走到——捲動區的捲軸以本世界的墨與凹紙上色（`scrollbar-color: ink-soft paper-sunk`、`thin`）而且一直在；根節點壓在整個子樹的中點、內容較寬時會落在畫面外，所以首次渲染把根捲進視野，之後不再干涉使用者的捲動。

### Named Rules

**The Scaled Depth Rule.** 層級一律表達為**帶刻度的水平帶**，不是縮排。縮排把「第五層」表達成一段空白，而**空白無法互相比較**——帶刻度的層帶可以橫向比寬度、縱向數深度，組織的輪廓才讀得出來。新的階層視圖沿用層帶與左緣標尺，不要退回可展開的縮排樹。

**The Shared Bus Rule.** 接線的橫段**走在該層既有的線上**（TSX 的 `RULE_OFFSET` 與層線共用同一個位移），不另畫一條平行的橫線。兩條 y 相近的平行橫線會互相冒充；共用一道墨之後，「層」與「接線」是同一筆，追鏈時整段一起亮。要在層帶上加任何橫向連接時，先找現成的那條線。

**The Rows Not Columns Rule.** 窄螢幕不橫向捲十欄的表格，改為一列一筆。AntD 的 `colgroup`、量測列與 `scroll={{ x }}` 的最小寬度在窄螢幕一律解除，否則整頁被撐出畫面。

**The One Line One Column Rule.** 帳冊的一欄就是一行，值不折行（「40 小時」折成兩行會讀成兩筆）。但不折行必須連著裁切：`overflow: hidden` 與 `text-overflow: ellipsis` 寫在儲存格本身，不是寫在個別頁面的 span——否則沒有另外處理過的表格會把長值印到隔壁欄上疊成兩層字。可能超長的欄位（信箱、模板名、姓名加部門）另外寫明 `width` 並把全文留在 `title`。逐列版反過來解除裁切：一列只放一個值，沒有隔壁欄可疊，裁切只會吃掉字尾。

**The Ruled To The Bottom Rule.** 兩欄並排而其中一欄較短時，短的那欄底下**不是一片空紙，是繼續排下去的格線**。`.wb-hr-field` 以 `--hr-row` 為週期的 repeating-linear-gradient 把線補到與鄰欄同高（`flex: 1 1 auto`），並與填了值的列共用同一個列高——**空白行與填值行必須是同一批線**，兩邊各自算高度就會讀成兩個人畫的兩本簿子。這是簽名欄「先畫線，再填值」在儀表板上的同一條規則。單欄時解除（沒有鄰欄要對齊）。

## Elevation & Depth

**這個世界沒有陰影。** `boxShadow` 與 `boxShadowSecondary` 在 Ant Design token 中被設為 `none`，按鈕的 shadow 一併關掉，提示訊息也去掉了預設陰影。深度只靠三件事：**紙的層次差**（`paper` → `paper-sunk`）、**劃線的輕重分級**，以及**整列反白**。

名冊列的長條軌道是同一條規則的最新一例：它是 `paper-sunk` 的凹槽，不是加了邊框的空盒；圖表提示框是 `border: 0` 的實心墨牌，不靠陰影浮起。釘在右緣的表格欄位是這條規則最吃力的地方：AntD 預設用陰影分界，本世界既不能用陰影、也不能改用垂直線，因此改以 `paper` / `paper-sunk` 的紙色層次差表示。

劃線分三級：`rule`（`#c3bfb5`，一般列線）、`rule-strong`（墨色，欄頭、書溝、簽收表）、以及刻度上的換更線（`deck-ink-soft` 全不透明，其餘整點線 55% 不透明）。

### Named Rules

**The No Shadow Rule.** 沒有任何元件以陰影表示層級、浮起或分界。建置中唯一一處 `box-shadow`（`.wb-spread > * + *` 的 `inset 3px 0 0 -2px`）是**用來畫第二條髮線**的書溝雙線，不是深度——帳冊在欄界畫雙線，單一細線夾在明暗兩面之間看不出來。不要把它當成陰影詞彙的開端。

## Shapes

零圓角，全系統。`--radius: 0`，Ant Design 的四級 `borderRadius*` 全部歸零。形狀語言只有三種：**矩形**（戳記塊、墨牌、徽章、按鈕）、**線**（劃線、時間軸、下拉的角）、**圓點**（刻度上的打卡墨點，12px，唯一的圓形，因為那是一滴墨）。

戳記塊是本世界的招牌輪廓：240px 見方、2px 外框、內縮 8px 的 1px 內框（`opacity: 0.45`）——內外雙框讓它讀起來是一顆印章，而不是一個深色方塊。

標籤不是彩色藥丸，是列首的一道 2px 直立墨記加文字。分頁頁碼不是方塊按鈕，選中者以 2px 底線表示。

### Named Rules

**The Horizontal Separation Rule.** 欄與欄之間**不畫垂直線**。表格欄頭的 `::before` 分隔線被關掉，釘住的欄位改用紙色層次差。本世界允許的直立筆畫只有三處，它們都不是「欄的分隔」：**書溝**（跨頁的摺線）、**時間刻度的軸**、以及**標籤列首的墨記**。新增表格或清單時不要以垂直線分欄。

**The Square Rule.** 沒有圓角，沒有膠囊，沒有藥丸。唯一的圓形是刻度上的墨點。

**唯一的例外，且它是規格強制的：** `/hr-dashboard` 的兩個組成環圈。歸檔能力 `openspec/specs/hr-dashboard/spec.md` 明文要求「SHALL 以環圈圖呈現」，因此這頁的圓形不是設計選擇，是規格義務。它寫在這裡是為了不留下一個沉默的矛盾給下一頁模仿。例外的邊界寫死：環圈**只承載比例**（切片依大小遞減、以 2px 紙色間隙分開、墨階為單調明度序列），**身分完全交給旁邊的排序清單**，環圈本身不放任何標籤。**新表面不得援引這個例外**——沒有自己的規格強制，就沒有圓形。

## Components

### Buttons
- **Shape:** 方角（0）、無陰影。
- **Primary:** 墨底（`ink`）、紙色字、墨色邊。
- **Disabled（primary）:** 不是淺字配墨底（那會變成一塊無字的深色方塊），改為透明底、`rule` 線框、`ink-soft` 字。
- **Default:** 透明底、`rule-strong` 線框、墨字。
- **Focus:** 2px `ink` 實線外框、offset 1px；深色面改為 `deck-ink`。

### Chips / Tags
- **Style:** 透明底、無外框，改以列首 2px `rule-strong` 直立墨記加 `record` 尺寸的墨字。
- **Alert 變體:** 墨記與文字同時改為 `alert`——僅限逾期／駁回／缺卡。

### Cards / Containers
**沒有卡片。** 分組由標題、劃線與紙色層次差完成。任何「白底方塊浮在底色上」的寫法都不屬於這個世界。
- `/admin/departments` 的組織剖面圖**直接畫在紙上**，上緣一道 2px `rule-strong` 收口；同一頁未改寫的清單模式仍留在 AntD Card 裡，那是尚未施作的既有狀態，**不是可以援引的先例**。

### Inputs / Fields
- **Style:** 透明底、`rule` 邊、零圓角——欄位是劃線的列，不是有框的盒子。
- **Hover:** 邊色轉為 `ink-soft`。
- **記號:** 下拉箭頭與日期圖示不用 AntD 的圖示字型，改為以 1.5px 邊框畫出的角與一頁曆輪廓，與自繪圖示同筆畫。

### Navigation（書邊 Spine）
- 232px 的油布深藍縱欄，項目為 `record` 尺寸、每列一條 `deck-rule` 底線、左側 18px 自繪圖示。
- **Hover:** 底色轉 `deck-raised`。**Active:** 整列反白（`deck-ink` 底、`deck` 字、600 字重），不加第二種顏色。
- 次級項目縮排 36px、字色降為 `deck-ink-soft`、行高更密。
- 徽章為反白墨塊；active 時黑白對調。
- 窄螢幕收為頂部一條可展開的深色標籤列。

### 空狀態 / 提示訊息 / 便箋
- 空狀態不用插圖（`.ant-empty-image` 隱藏），只留一行 `ink-soft` 的寬字距說明。
- 提示訊息是方形墨牌（墨底紙字、零圓角、無陰影），圖示由 1.5px 邊框畫出的勾／豎取代 AntD 的實心圖示。
- 便箋（`.ant-alert`）是 `paper-sunk` 底、墨字、起首一道 2px 記號的註記塊，不用 AntD 由 `colorInfo` 推導的底色，也不顯示實心圓形圖示。主從靠字級與字重，不靠灰階：內文用 `ink` 而非 `ink-soft`，因為後者在 `paper-sunk` 上只有 4.31:1，低於內文所需的 4.5:1。警示與錯誤只把起首記號與標題換成 `alert`，內文維持墨色。
- 便箋的樣式不加 `.wb-page` 前綴：登入頁在 `.wb-auth` 底下，Modal 走 portal，限定範圍會讓這兩處留著看不清的預設灰底。

### 戳記塊 Stamp（招牌元件）
240px 見方的墨印，全系統唯一的主要動作。由上而下三層：編號行（日期，0.625rem／0.18em）、動作詞（`t-title` 1.5rem／700，最重的墨）、時刻讀數（0.9375rem／400，上緣一條細線分隔）。
- **Hover:** 底色沉為 `ink-pressed`。
- **Active:** `translateY(2px)`——戳記落下，全系統唯一的慶祝動作，同時刻度上以 120ms 的墨水暈開長出該時刻的墨點。
- **本更已結（disabled）:** 墨印退為壓痕——透明底、黃銅框與黃銅字；編號小字改 `ink-soft`（黃銅不承載內文）。
- `prefers-reduced-motion: reduce` 時 transition 與 animation 全部關閉。

### 值更刻度 WatchScale（招牌元件）
左頁的垂直時間刻度：`44px` 標時欄 + `2px` 軸 + 內容欄。**先有格線，再逐格填字**——每條整點刻線橫貫整頁，沒填的那幾行仍然是簿子的一部分。刻線分三級：換更（班次起訖）最重、整點次之、休息時段以斷口表示（格線與軸在該段讓開）。此刻以一條 `deck-ink-soft` 細游標線標出。打卡為 12px 墨點；位置太近的兩筆合併為一筆標示並列名目，數量不會憑空消失。
- **不壓字的三條規則。** 刻度每小時至少 `36px` 高（`--scale-min-h`，元件依班次長度算出），手機上才不會只剩內容那麼高；貼著換更線不到 `16px` 的整點只畫線不標時；註記間距不到 `22px` 的打卡一律合併。兩個門檻都由每小時最小高度換算成分鐘，刻度只會更高，間距只會更寬。
- **內容欄只放打卡註記。** 註記以絕對定位釘在時刻上，任何流式內容放進同一欄都會被壓字；班次事實（應出勤時數、休息時段、假日）寫在刻度上方，以 `auto-fit` 網格並排，窄了自動換列。

### 簽名欄 SignatureField（招牌元件）
**先畫線，再填值。** 背景是 3rem 一格的重複格線，已填的列以紙色底疊在空白線上、下緣 `rule-strong`。沒填的線繼續排到欄底——簽收表本來就長這樣，那不是為了填空白畫的裝飾。結案時整欄的線與說明改為黃銅。

### 邊欄條目 MarginEntry
待簽件數與假別餘額不是卡片，是帳冊右頁下緣的條目：左名目（`record`）、右數值（`head`／600）、下緣一條 `rule`。可帶 `alert` 或 `signed`（黃銅）色調。

### 例外行 ExceptionLine（招牌元件）
一筆例外是**一行可讀的句子，不是一張卡**。四欄網格 `minmax(0,1fr) auto auto 1.5rem`：名目（600）加其下一行 `ink-soft` 的小字說明（維度、缺勤日數、人數）、差距（`alert`／600／等寬）、該組出勤率、以及固定 `1.5rem` 的動作欄。最小列高 `--hr-row`，下緣一條 `rule`，hover 為 `paper-sunk`。
- **動作永遠看得見。** 動作欄寬度固定、**不隨 hover 出現**，因此所有列的動作落在同一條垂直線上——只有 hover 才看得見的動作等於沒有做。
- **語意是 `<button>`**（不是 `<a onClick>`）：後者不在 tab 順序裡，一欄唯一的動作會變成只有滑鼠按得到，焦點框也永遠不會出現。
- **空狀態必須自己成立**：這個構成最常出現的狀態之一就是「沒有例外」，它是一行 `ink-soft`、`record` 字級、`0.06em` 寬字距的說明，與全站空狀態同一種寫法。

### 名冊列 RegisterRow（招牌元件）
排序後的分組比較，長條**畫在列裡**而不是另開一張圖：`7rem` 名目 ／ 軌道 ／ 右對齊數值。軌道 `10px` 高、底為 `paper-sunk`（不是外框），填色為 `ink`；`data-below='true'` 時整條換成 `alert`，門檻與例外清單同一條（低於基準 3 個百分點），否則上方說某一組需要處理、下方卻把差 0.1 點的也染紅，兩者互相拆台。
- **基準線**：`[data-baseline]::after` 在整體出勤率的位置畫一道 1px、55% 不透明的墨線，上下各溢出 3px。**所有列共用同一條**，這是「方向與距離」在一條線上的表達。
- 填色必須 `display: block`——`span` 預設 inline，`inline-size` 對它無效，長條會整條消失只剩一條淺色空槽。
- 警示墨出現在哪裡，解釋它的那句話就要出現在哪裡：每個名冊上方有一行 `label` 字級的門檻註記。
- **一頁一個入場動作。** 長條由 0 畫到值（`wb-ink`，560ms `cubic-bezier(0.16, 1, 0.3, 1)`，逐列延遲 `28ms`），是筆在紙上把線拉出來，不是圖表在表演。整包寫在 `prefers-reduced-motion: no-preference` 之下；這一頁其餘圖表一律 `isAnimationActive={false}`。它與戳記落下（唯一的慶祝動作）不衝突：一個是結果的入場，一個是動作的回饋。

### 圖表 Charts
本世界的圖表是帳冊的延伸，不是另一套語言。
- **座標軸**：X 軸線用 `rule`、Y 軸不畫線，刻度字 11px `ink-soft`，不畫格線。
- **序列**：線為 2px `ink`、點 r=3 同色；面積與長條一律 `ink`。**入場動畫只給一處**（見下），其餘 `isAnimationActive={false}`。
- **提示框**：方形墨牌（`ink` 底、零圓角、`border: 0`、無陰影、13px），**文字色明寫**——項目 `paper`、標籤 `deck-ink-soft`。見 The Own Ground Own Ink Rule。
- **環圈**（僅 `/hr-dashboard`，規格強制）：內外徑 58%／86%、切片間 2px `paper` 間隙當作描邊、依大小遞減、墨階由 `ink` 連續內插到 `chart-ink-faint`。旁邊一定要有排序清單：`10px` 方形色記（不是圓點）＋ 名稱 ＋ 「人數 · 百分比」。
- **資料不足時不要畫壞掉的圖**：期間只涵蓋一個彙總區間時折線改為一行帳冊敘述（一個孤點落在空白座標系裡看起來像圖表壞了），並在其下補 `.wb-hr-field` 的格線。

### 文字動作 LinkButton
語意上是 `<button>`（觸發面板而非導覽），外觀沿用本世界的連結：無邊框無底、`ink` 字、`underline` 加 `text-underline-offset: 3px`，hover 轉 `alert`。用於一欄裡的次要下鑽入口。

### 組織剖面 OrgProfile（招牌元件）
部門階層是一張**有深度刻度的剖面**，不是縮排清單。層帶與配位見 Layout；以下是這張圖上的墨與狀態。
- **節點不是方盒，是壓在一條線上的三行字**：`paper` 底、下緣 2px `rule-strong`，沒有外框、沒有圓角、沒有陰影。
- **墨的位階是名稱 → 主管 → 人數／動作**：部門名 `head`／600／`ink`，主管名 `record`／`ink`，人數與動作列降為 `ink-soft`。**動作刻意是次要墨**——每列尾隨一排全墨文字連結，正是這張圖要擺脫的企業後台預設；但它們**固定佔一列、永遠看得見**，不靠 hover 出現。
- **「主管待補」不是警示**：它是 `ink-soft` 的字加一道 `rule` 的底線——一格**待填的空線**，不是紅字。見 The One Alert Rule。
- **指揮鏈追跡（trace）**：游標或焦點落在任一節點時，它到根的整條鏈轉為實墨（接線加粗為 2px `ink`），其餘節點、層線與接線一律降為 25% 不透明。這是這張圖上唯一的互動表演。
- **追跡不得只靠滑鼠**：焦點由節點內的按鈕冒泡上來，點擊節點本身可鎖定／解除同一條鏈——只有 hover 才到得了的主角互動，在鍵盤與觸控上等於不存在。過場僅 160ms 的 opacity／背景，且整段寫在 `prefers-reduced-motion: no-preference` 之下。
- **拖曳搬移**：被拖的節點沉為 `paper-sunk`、45% 不透明；可放置的目標用本世界既有的**整列反白**（`ink` 底、下緣同色），不用邊框也不用陰影，並依 The Own Ground Own Ink Rule **自己寫出文字色**（名稱／主管／人數轉 `paper`，動作列暫時隱藏）。非法目標（自己、自己的子孫、現任父層）在前端就不接受放置；伺服端拒絕時重新取樹還原畫面。
- **停用的部門不畫在這張圖上**。剖面是拿來盤點的，已經不運作的單位會把輪廓撐胖；要處理它們請切到清單模式。
- **一個值兩處寫**：TSX 的 `NODE_H` 必須等於 `.wb-org-node` 的 `block-size`（目前 84px）。接線的起點由 `NODE_H` 算出來，兩邊一旦漂移，線就會從文字中間長出來。改高度時兩處一起改。

## Do's and Don'ts

### Do:
- **Do** 用水平劃線與紙色層次差（`#e8e6e0` → `#dedbd3`）分隔，這是本世界唯一的分隔手段。
- **Do** 讓警示紅維持 `#b02f24`。合約值 `#c4362a` 在帳冊紙上只有 4.34:1，未達內文門檻；現值為 5.2:1。
- **Do** 把落在班次區間外的打卡（墨點與時刻）印為警示色，因為它只能釘在邊界、位置不如實。
- **Do** 保持數字等寬（`tabular-nums lining-nums`），新元件不得關掉。
- **Do** 用整列反白表示選中與所在，不要引入第二種顏色。
- **Do** 自繪 1.5px 筆畫的 SVG 圖示；連 AntD 的下拉箭頭、日期圖示、分頁箭號與訊息圖示都已用同筆畫重畫。
- **Do** 把字體 CSS 留在 `public/fonts/noto-tc.css` 並由 `index.html` 連結，不要併入應用 bundle。
- **Do** 改色時同步 `src/styles/ledger.css` 與 `src/app/Providers.tsx` 的 `LEDGER_THEME`，兩處值必須一致。
- **Do** 讓自帶底色的表面自己寫出文字色並實測對比；`ink` 既是序列色也是提示框底色，繼承來的預設值有真實機率等於底色。
- **Do** 讓圖表以位置、排序與直接標籤承擔身分，墨只編碼量值。
- **Do** 在兩欄不等高時用 `--hr-row` 的格線把短欄補到鄰欄高度；空白行與填值行必須是同一批線。
- **Do** 把警示墨的門檻（低於基準 3 個百分點）印在讀者看得到的地方，並讓同一頁上的每一處警示用同一條門檻。
- **Do** 讓下鑽動作固定佔一欄、永遠可見；不要做只有 hover 才出現的動作。
- **Do** 用帶刻度的層帶與左緣深度標尺表達階層，並讓接線的橫段走在該層既有的線上。
- **Do** 讓以 hover 驅動的主角互動同時接得到焦點與點擊；焦點可由子元件的按鈕冒泡上來。
- **Do** 在溢出無法避免時把捲軸染成本世界的色並一直顯示，再把讀者該先看到的節點捲進視野。
- **Do** 在同一個值被寫在 TSX 與 CSS 兩處時（如節點高度 84px）於兩邊都留下註記，說明對方是誰。

### Don't:
- **Don't** 用卡片、圓角或陰影。`--radius: 0`，`boxShadow: none`，沒有例外。
- **Don't** 在欄與欄之間畫垂直線。釘住的欄位用紙色層次差，不用邊框也不用陰影。
- **Don't** 讓黃銅承載內文，也不要讓它在一頁上出現第二次——它只屬於「本更已結」。
- **Don't** 把警示紅用在逾期／駁回／缺卡／區間外打卡以外的任何地方。
- **Don't** 用彩色藥丸標籤、膠囊按鈕、空狀態插圖，或 AntD 圖示字型的字符。
- **Don't** 在這個世界加紙紋、織理或紅色邊線這類表面材質——結構已經承擔了這個角色，材質只會讓它「太花俏、不像工作工具」。
- **Don't** 為圖表自創一組分類色盤或色相編碼。驗證器對本世界的墨階判定「reads gray」，那是承諾的結果不是缺陷；身分交給清單。
- **Don't** 把 `/hr-dashboard` 的環圈當成「本世界開放了圓形」。那是 `openspec/specs/hr-dashboard/spec.md` 的強制條款，沒有同等強制的新表面不得援引。
- **Don't** 讓 `chart-ink-faint`（`#b3b8c0`）承載文字或任何必須讀得出來的資訊；它是量值刻度的一端。
- **Don't** 用文字符號當記號或圖示——箭號、勾、點都要用 1.5px 筆畫的自繪 SVG。
- **Don't** 用縮排表達階層——空白無法比較，可展開的縮排樹是這張圖明確拒絕的前身。
- **Don't** 在層線旁邊另畫一條平行的橫向接線；共用同一道墨，否則兩條線互相冒充。
- **Don't** 把「缺主管」「尚未設定」這類待填狀態印成警示色；警示色的用途已經枚舉完畢。
- **Don't** 讓節點退回方盒（外框、圓角、陰影），也不要讓節點上的動作連結變成全墨的一排。
- **Don't** 假設其餘管理後台頁面已經完成施作；它們只繼承了 token，帳冊語彙要逐頁補。
