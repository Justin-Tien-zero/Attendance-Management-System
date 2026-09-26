-- 人力與出勤儀表板所需的欄位。
--
-- 三個欄位皆為新增，對既有 API 契約為非破壞性。
-- 順序上必須先回填 work_schedules.code 再建立唯一索引，否則既有班表會全部留空。

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "gender" VARCHAR(20) NOT NULL DEFAULT 'undisclosed',
ADD COLUMN     "termination_date" DATE;

-- AlterTable
ALTER TABLE "work_schedules" ADD COLUMN     "code" VARCHAR(10);

-- 回填既有班表的代碼。
-- 以完整名稱比對而非前綴，避免「G班」與「G1班」互相誤判。
-- 對應不到的班表留空，於依班別分組的統計中歸入未指派，管理者可事後於班表頁補上。
UPDATE "work_schedules" SET "code" = m."code"
FROM (VALUES
  ('A班', 'A'), ('B班', 'B'), ('C班', 'C'), ('G班', 'G'), ('G1班', 'G1'),
  ('A 班', 'A'), ('B 班', 'B'), ('C 班', 'C'), ('G 班', 'G'), ('G1 班', 'G1'),
  ('A shift', 'A'), ('B shift', 'B'), ('C shift', 'C'), ('G shift', 'G'), ('G1 shift', 'G1')
) AS m("name", "code")
WHERE "work_schedules"."name" = m."name" AND "work_schedules"."code" IS NULL;

-- CreateIndex
-- PostgreSQL 的唯一索引視每個 NULL 為相異值，因此未回填到代碼的班表可以並存。
CREATE UNIQUE INDEX "work_schedules_code_key" ON "work_schedules"("code");

-- CreateIndex
-- 人數趨勢與離職率會以離職日篩選區間。
CREATE INDEX "users_termination_date_idx" ON "users"("termination_date");

-- 補齊五個班別。已存在相同代碼者不動，避免覆寫管理者調整過的緩衝分鐘數與工作日。
-- 一律以 is_default = false 插入：既有資料庫已有預設班表，全新資料庫則由 seed 指定。
INSERT INTO "work_schedules" (
  "id", "name", "code", "start_minute", "end_minute",
  "break_start_minute", "break_end_minute",
  "late_grace_minutes", "early_leave_grace_minutes", "workdays", "is_default",
  "created_at", "updated_at"
)
VALUES
  (gen_random_uuid(), 'A班',  'A',  360,  840,   0,   0, 10, 0, ARRAY[1,2,3,4,5], false, NOW(), NOW()),
  (gen_random_uuid(), 'B班',  'B',  840, 1320,   0,   0, 10, 0, ARRAY[1,2,3,4,5], false, NOW(), NOW()),
  -- C 班跨日：下班時間早於上班時間，工時歸戶以上班日為準
  (gen_random_uuid(), 'C班',  'C', 1320,  360,   0,   0, 10, 0, ARRAY[1,2,3,4,5], false, NOW(), NOW()),
  -- G 班是唯一有休息時段的班別：12:00-12:40 共 40 分鐘
  (gen_random_uuid(), 'G班',  'G',  480, 1000, 720, 760, 10, 0, ARRAY[1,2,3,4,5], false, NOW(), NOW()),
  (gen_random_uuid(), 'G1班', 'G1', 480,  960,   0,   0, 10, 0, ARRAY[1,2,3,4,5], false, NOW(), NOW())
ON CONFLICT ("code") DO NOTHING;
