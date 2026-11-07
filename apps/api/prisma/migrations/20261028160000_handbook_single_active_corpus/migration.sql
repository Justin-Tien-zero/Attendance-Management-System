-- 同一時間至多只能有一個啟用中的語料版本。
--
-- Prisma schema 表達不出「部分唯一索引」（只對 is_active = true 的列唯一），
-- 只能寫在這裡。手寫而非由 migrate diff 產生，因此日後若有人重新產生 migration，
-- 這段不會自動出現——改動 handbook_corpora 的結構時務必確認本索引仍在。
--
-- 為什麼要在資料庫層守：匯入是「寫入新版本 → 停用舊版本 → 啟用新版本」的多步驟
-- 操作。只靠程式邏輯，兩個匯入同時進行時會留下兩個啟用中的版本，而問答會
-- 隨機讀到其中一個——那種錯誤在問答結果裡看起來只是「答得怪怪的」，極難追查。
CREATE UNIQUE INDEX "handbook_corpora_single_active"
  ON "handbook_corpora" ("is_active")
  WHERE "is_active" = true;
