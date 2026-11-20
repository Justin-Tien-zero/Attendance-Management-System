# @ams/handbook-ingest

員工手冊（中英對照 `.docx`）的解析與切塊，產出供手冊問答（`/handbook`）使用的語料。

這個套件只負責「把文件變成區塊」，不碰資料庫、不需要任何 API 金鑰。
向量化與寫入資料庫在 `apps/api/src/modules/handbook/import-cli.ts`，因為那裡才有
Prisma schema、環境變數驗證與可抽換的嵌入服務介面。

## 手冊的保密約束

**手冊本身與所有衍生產物一律不進版控。** `private/` 已列入 `.gitignore`，
並有 pre-commit hook（`.githooks/pre-commit`）擋下任何 `private/` 底下的檔案與
office 副檔名。

衍生產物同樣受限：去識別化只移除公司名與人名，完整的政策條文、薪酬級距與
稅務規定仍然留在 `units.json` 與 `chunks.json` 裡。

```
private/handbook/
  <手冊>.docx              ← 來源，一次只放一份
  redaction.json           ← 去識別化規則與排除章節
  parsed/                  ← 解析與切塊的產物
  eval/questions.json      ← 評估集
  eval/results/            ← 每次評估的報告
```

## 更新語料的完整流程

手冊出新版時照這個順序走。每一步都會印出可比對的數字，與前一版差太多就先查清楚
再往下，不要直接匯入——錯誤進了向量庫之後要到問答階段才會浮現，屆時極難追查。

### 1. 換檔案

把舊的 `.docx` 從 `private/handbook/` 移走，放進新版。

**舊的一定要移走。** 解析器會自動尋找該目錄底下唯一的 `.docx`，發現兩份時直接
報錯要求指明——這是刻意的，免得默默解析到舊版還以為更新過了。

### 2. 解析

```bash
npm run parse --workspace @ams/handbook-ingest
```

產出 `parsed/units.json`、`toc.json`、`report.json`、`redaction-report.json`。

**兩份報告都要看：**

- **`redaction-report.json`** — 去識別化的結果，以及出口掃描到的疑似可識別資訊
  （網址、email、網域、股票代號）。新版手冊可能出現現有規則蓋不到的新人名或新網址。
  **掃描到東西就去補 `redaction.json` 的規則再跑一次**，不要帶著它往下走。
- **`report.json`** — 解析品質。標題缺中譯、段落只有單一語言、疑似非內容的區塊
  （版本修訂紀錄之類）都會列在這裡。

找不到 `redaction.json` 時解析器會印出警告但仍然產出——那份產物未經去識別化，
不得對外展示。

### 3. 人工檢視

```bash
npm run review --workspace @ams/handbook-ingest
```

列出解析器判斷不確定的地方。解析器不會自作主張修補，它把疑點標出來交給人看。

### 4. 切塊

```bash
npm run chunk --workspace @ams/handbook-ingest
```

產出 `parsed/chunks.json`，並印出區塊數、大小分佈、中文側單薄的區塊數、向量化總量
與每章的區塊數。

基準（2026-11 的版本）：**126 個區塊、向量化總量約 34,800 tokens**。

### 5. 驗評估集（不花錢）

```bash
npm run handbook:eval -- --check
```

確認評估集裡的期望章節在新語料中仍然存在。手冊改版若重排了章節，評估集會失效——
到時候命中率會暴跌，但那是題目過時而非系統退步。**先分清楚，再去看數字。**

這一步不呼叫任何外部服務，也不需要資料庫。

### 6. 匯入

```bash
# 本機
npm run handbook:import -- private/handbook/parsed/chunks.json

# 正式環境：先在部署平台開啟資料庫的對外連線，再以環境變數覆寫目標
$env:DATABASE_URL = '<正式資料庫的對外連線字串>'
npm run handbook:import -- private/handbook/parsed/chunks.json
Remove-Item Env:DATABASE_URL
```

匯入會先印出**目標資料庫**要求確認，確認前請核對主機名稱。連線字串解析不出主機時
指令會直接中止——核對不了目標就不該往下走。

匯入的方式是「建立新版本 → 全部寫完才切換啟用」：

- 切換前舊語料一直是活的，線上**沒有空窗**
- 中途失敗時舊語料原封不動，未完成的版本連同其區塊一併刪除
- 完成後**不需要重新部署**，服務每次提問都會重查啟用中的版本

### 7. 量一次

```bash
npm run handbook:eval
```

與 `private/handbook/eval/results/` 裡的前一份報告比對。

基準（2026-11-18，126 區塊 / voyage-4 / topK=5 / 20 題）：

| 指標       | Opus 5.5 | Sonnet 5.5 |
| ---------- | -------- | ---------- |
| 檢索命中率 | 100%     | 100%       |
| 引用命中率 | 100%     | 100%       |
| 拒答正確率 | 100%     | 100%       |
| 誤拒答率   | 0%       | 0%         |
| 回應中位數 | 3579ms   | 2516ms     |

兩者品質分不出高下，因此選 Sonnet（較快、成本一半）。
**這份評估集已無鑑別力**——20 題全對只證明沒有明顯壞掉。要比較模型優劣需補入
跨章節、以及語料中存在相近但不同規定的題目。

## `redaction.json` 的格式

```json
{
  "_comment": "說明文字",
  "rules": [{ "find": "要替換的詞", "replace": "替換成的詞" }],
  "excludeChapters": ["公司介紹篇", "Company Introduction"]
}
```

- **`rules`** — 規則**不必自行依長度排序**，程式會自動長詞優先套用。否則
  「某某科技」會先被「某某」的規則切掉半截，留下殘字。
- **`excludeChapters`** — 整章排除，中英章名都要列（TOC 兩種寫法都會出現）。
  目前排除公司介紹篇；版本修訂紀錄由解析器自行辨識，不需列在這裡。

規則檔含可識別公司與人員的詞彙，因此也在 `private/` 底下、不進版控。

## 兩件日後會浮現的事

**舊語料不會被刪。** 每次匯入新增一個版本，舊的只標記為停用。一份約 1.5 MB，
要清理的話刪除 `handbook_corpora` 中 `is_active = false` 的列即可（區塊會連帶刪除）。

**換嵌入模型必須整批重建。** 不同模型的向量不在同一個空間，新舊混用的檢索結果
沒有意義。`handbook:eval` 會在語料記錄的模型與目前設定不符時拒絕執行，但匯入本身
不會擋——換模型時要記得重跑整個流程。

## 測試

```bash
npm test --workspace @ams/handbook-ingest
```

解析、語言判定、切塊、去識別化都有單元測試，不需要手冊檔案即可執行
（測試資料是人工構造的，不含任何真實內容）。
