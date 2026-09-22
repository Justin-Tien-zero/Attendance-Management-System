-- 班表：休息時段由「分鐘數」改為明確的起訖時刻。
-- 先新增欄位並回填，再移除舊欄位，既有班表的單日應出勤時數才不會改變。
ALTER TABLE "work_schedules"
  ADD COLUMN "break_start_minute" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "break_end_minute" INTEGER NOT NULL DEFAULT 0;

-- 舊程式假定休息位於班次正中央，回填時沿用同一位置，
-- 使既有假單即使重算也會得到與遷移前相同的時數。
UPDATE "work_schedules"
SET "break_start_minute" = ("start_minute" + FLOOR((
      (CASE WHEN "end_minute" > "start_minute"
            THEN "end_minute" - "start_minute"
            ELSE 1440 - "start_minute" + "end_minute" END) - "break_minutes") / 2)::int) % 1440,
    "break_end_minute" = ("start_minute" + FLOOR((
      (CASE WHEN "end_minute" > "start_minute"
            THEN "end_minute" - "start_minute"
            ELSE 1440 - "start_minute" + "end_minute" END) - "break_minutes") / 2)::int
      + "break_minutes") % 1440
WHERE "break_minutes" > 0;

ALTER TABLE "work_schedules" DROP COLUMN "break_minutes";

-- 假別：新增單次最少時數與允許的請假單位。
ALTER TABLE "leave_types"
  ADD COLUMN "allowed_units" TEXT[] DEFAULT ARRAY['full_day', 'half_day_am', 'half_day_pm', 'hourly']::TEXT[],
  ADD COLUMN "minimum_leave_minutes" INTEGER NOT NULL DEFAULT 60;

-- 既有假別維持原行為：下限等於原本的最小時數單位，且四種單位全開。
UPDATE "leave_types"
SET "allowed_units" = ARRAY['full_day', 'half_day_am', 'half_day_pm', 'hourly']::TEXT[],
    "minimum_leave_minutes" = "minimum_unit_minutes";

-- 請假單：記錄建立時所選的請假單位。
ALTER TABLE "leave_requests" ADD COLUMN "unit" VARCHAR(20) NOT NULL DEFAULT 'hourly';

-- 既有假單依起訖時刻回推單位；無法歸類者維持預設的小時假。
-- 這只影響列表顯示，時數與各項計算仍以 start_at / end_at 為準。
-- 註：UPDATE 的目標表不可由 FROM 中的 LATERAL 引用，因此時刻運算直接內聯。
UPDATE "leave_requests" lr
SET "unit" = CASE
      WHEN (EXTRACT(HOUR FROM lr."start_at" AT TIME ZONE 'Asia/Taipei') * 60
            + EXTRACT(MINUTE FROM lr."start_at" AT TIME ZONE 'Asia/Taipei'))::int = ws."start_minute"
       AND (EXTRACT(HOUR FROM lr."end_at" AT TIME ZONE 'Asia/Taipei') * 60
            + EXTRACT(MINUTE FROM lr."end_at" AT TIME ZONE 'Asia/Taipei'))::int = ws."end_minute"
      THEN 'full_day'
      WHEN ws."break_start_minute" <> ws."break_end_minute"
       AND (EXTRACT(HOUR FROM lr."start_at" AT TIME ZONE 'Asia/Taipei') * 60
            + EXTRACT(MINUTE FROM lr."start_at" AT TIME ZONE 'Asia/Taipei'))::int = ws."start_minute"
       AND (EXTRACT(HOUR FROM lr."end_at" AT TIME ZONE 'Asia/Taipei') * 60
            + EXTRACT(MINUTE FROM lr."end_at" AT TIME ZONE 'Asia/Taipei'))::int = ws."break_start_minute"
      THEN 'half_day_am'
      WHEN ws."break_start_minute" <> ws."break_end_minute"
       AND (EXTRACT(HOUR FROM lr."start_at" AT TIME ZONE 'Asia/Taipei') * 60
            + EXTRACT(MINUTE FROM lr."start_at" AT TIME ZONE 'Asia/Taipei'))::int = ws."break_end_minute"
       AND (EXTRACT(HOUR FROM lr."end_at" AT TIME ZONE 'Asia/Taipei') * 60
            + EXTRACT(MINUTE FROM lr."end_at" AT TIME ZONE 'Asia/Taipei'))::int = ws."end_minute"
      THEN 'half_day_pm'
      ELSE 'hourly'
    END
FROM "users" u
JOIN "work_schedules" ws ON ws."id" = u."work_schedule_id"
WHERE lr."user_id" = u."id";

-- 原本的時刻範圍約束同時引用了 break_minutes，隨該欄位一併被移除，
-- 在此以新的休息欄位重建，維持「時刻必須落在一日之內」的不變量。
ALTER TABLE "work_schedules"
  ADD CONSTRAINT "work_schedules_minute_range"
  CHECK (
    "start_minute" BETWEEN 0 AND 1439
    AND "end_minute" BETWEEN 0 AND 1439
    AND "break_start_minute" BETWEEN 0 AND 1439
    AND "break_end_minute" BETWEEN 0 AND 1439
    AND "late_grace_minutes" >= 0
    AND "early_leave_grace_minutes" >= 0
  );
