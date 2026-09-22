-- ============================================================================
-- 資料庫層級的不變量。
--
-- Prisma schema 無法宣告 CHECK 約束與部分唯一索引，因此以原生 SQL 補上。
-- 這些是最後一道防線：應用層仍須先以明確的錯誤代碼攔截，資料庫約束只負責
-- 在程式有缺陷時阻止資料進入不一致狀態。
-- ============================================================================

-- 額度：已使用時數不得為負，也不得超過核給時數。
-- 防止併發扣抵造成超領，以及回補邏輯出錯造成負值。
ALTER TABLE "leave_balances"
  ADD CONSTRAINT "leave_balances_used_minutes_range"
  CHECK ("used_minutes" >= 0 AND "used_minutes" <= "granted_minutes");

-- 額度：核給時數不得為負。
ALTER TABLE "leave_balances"
  ADD CONSTRAINT "leave_balances_granted_minutes_non_negative"
  CHECK ("granted_minutes" >= 0);

-- 額度：失效時數不得為負，也不得超過核給時數。
ALTER TABLE "leave_balances"
  ADD CONSTRAINT "leave_balances_forfeited_minutes_range"
  CHECK (
    "forfeited_minutes" IS NULL
    OR ("forfeited_minutes" >= 0 AND "forfeited_minutes" <= "granted_minutes")
  );

-- 額度：期間與到期日的先後順序。
ALTER TABLE "leave_balances"
  ADD CONSTRAINT "leave_balances_period_order"
  CHECK ("period_end" >= "period_start" AND "expires_at" >= "period_start");

-- 加班：核准時數不得超過申請時數，也不得為負。
ALTER TABLE "overtime_requests"
  ADD CONSTRAINT "overtime_requests_approved_minutes_range"
  CHECK (
    "approved_minutes" IS NULL
    OR ("approved_minutes" >= 0 AND "approved_minutes" <= "requested_minutes")
  );

-- 加班：申請時數必須為正，且結束必須晚於開始。
ALTER TABLE "overtime_requests"
  ADD CONSTRAINT "overtime_requests_requested_minutes_positive"
  CHECK ("requested_minutes" > 0);

ALTER TABLE "overtime_requests"
  ADD CONSTRAINT "overtime_requests_time_order"
  CHECK ("end_at" > "start_at");

-- 請假：時數必須為正，且結束必須晚於開始。
ALTER TABLE "leave_requests"
  ADD CONSTRAINT "leave_requests_total_minutes_positive"
  CHECK ("total_minutes" > 0);

ALTER TABLE "leave_requests"
  ADD CONSTRAINT "leave_requests_time_order"
  CHECK ("end_at" > "start_at");

-- 請假：代理人不得為申請人本人。
ALTER TABLE "leave_requests"
  ADD CONSTRAINT "leave_requests_deputy_not_self"
  CHECK ("deputy_id" IS NULL OR "deputy_id" <> "user_id");

-- 使用者：不得將自己設為自己的直屬主管（環路的最簡情形）。
-- 更長的環路仍由應用層檢查，資料庫無法以 CHECK 表達。
ALTER TABLE "users"
  ADD CONSTRAINT "users_manager_not_self"
  CHECK ("manager_id" IS NULL OR "manager_id" <> "id");

-- 部門：不得將自己設為自己的上層部門。
ALTER TABLE "departments"
  ADD CONSTRAINT "departments_parent_not_self"
  CHECK ("parent_id" IS NULL OR "parent_id" <> "id");

-- 班表：預設班表全系統只能有一份。
CREATE UNIQUE INDEX "work_schedules_single_default"
  ON "work_schedules" ("is_default")
  WHERE "is_default" = true;

-- 班表：時刻必須落在一日之內（0 至 1439 分）。
ALTER TABLE "work_schedules"
  ADD CONSTRAINT "work_schedules_minute_range"
  CHECK (
    "start_minute" BETWEEN 0 AND 1439
    AND "end_minute" BETWEEN 0 AND 1439
    AND "break_minutes" >= 0
    AND "late_grace_minutes" >= 0
    AND "early_leave_grace_minutes" >= 0
  );

-- 簽核規則：關卡數必須為正，區間上限不得小於下限。
ALTER TABLE "approval_flow_rules"
  ADD CONSTRAINT "approval_flow_rules_required_steps_positive"
  CHECK ("required_steps" >= 1);

ALTER TABLE "approval_flow_rules"
  ADD CONSTRAINT "approval_flow_rules_minute_range"
  CHECK (
    "min_minutes" IS NULL
    OR "max_minutes" IS NULL
    OR "max_minutes" >= "min_minutes"
  );

-- 簽核規則：適用於所有情況的預設規則，每種單據類型只能有一條。
CREATE UNIQUE INDEX "approval_flow_rules_single_default_per_type"
  ON "approval_flow_rules" ("request_type")
  WHERE "is_default" = true;

-- 簽核關卡：關卡序號由 1 起算。
ALTER TABLE "approval_steps"
  ADD CONSTRAINT "approval_steps_order_positive"
  CHECK ("step_order" >= 1);

-- 特休法定核給的冪等性：同一使用者、同一假別、同一期間起日只能有一筆法定核給。
-- 人工調整與加班轉入不受此限，因此使用部分唯一索引而非一般唯一約束。
CREATE UNIQUE INDEX "leave_balances_statutory_grant_unique"
  ON "leave_balances" ("user_id", "leave_type_id", "period_start")
  WHERE "source" = 'statutory';

-- 出勤：工作分鐘數不得為負。
ALTER TABLE "attendance_records"
  ADD CONSTRAINT "attendance_records_work_minutes_non_negative"
  CHECK ("work_minutes" IS NULL OR "work_minutes" >= 0);

-- 附件：檔案大小必須為正。
ALTER TABLE "attachments"
  ADD CONSTRAINT "attachments_size_positive"
  CHECK ("size_bytes" > 0);

-- 系統設定：單列資料表，id 只允許固定值。
ALTER TABLE "system_settings"
  ADD CONSTRAINT "system_settings_singleton"
  CHECK ("id" = 'singleton');
