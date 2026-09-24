-- AlterTable
ALTER TABLE "attendance_records" ADD COLUMN     "corrected_by_request_id" UUID;

-- AlterTable
ALTER TABLE "system_settings" ADD COLUMN     "missing_punch_deadline_days" INTEGER NOT NULL DEFAULT 7,
ADD COLUMN     "missing_punch_monthly_limit" INTEGER NOT NULL DEFAULT 3,
ADD COLUMN     "missing_punch_time_source" VARCHAR(20) NOT NULL DEFAULT 'manual';

-- CreateTable
CREATE TABLE "missing_punch_requests" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "work_date" DATE NOT NULL,
    "side" VARCHAR(20) NOT NULL,
    "punch_at" TIMESTAMPTZ(3) NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "status" VARCHAR(20) NOT NULL,
    "closed_at" TIMESTAMPTZ(3),
    "close_reason" VARCHAR(500),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "missing_punch_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "missing_punch_requests_user_id_status_idx" ON "missing_punch_requests"("user_id", "status");

-- CreateIndex
CREATE INDEX "missing_punch_requests_user_id_work_date_idx" ON "missing_punch_requests"("user_id", "work_date");

-- CreateIndex
CREATE INDEX "missing_punch_requests_status_work_date_idx" ON "missing_punch_requests"("status", "work_date");

-- AddForeignKey
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_corrected_by_request_id_fkey" FOREIGN KEY ("corrected_by_request_id") REFERENCES "missing_punch_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "missing_punch_requests" ADD CONSTRAINT "missing_punch_requests_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- 同一日的同一側只允許一張未結案的補卡申請。
-- 以部分唯一索引在資料庫層擋下，不只依賴應用層檢查，避免併發送出兩張。
CREATE UNIQUE INDEX "missing_punch_requests_open_unique"
  ON "missing_punch_requests" ("user_id", "work_date", "side")
  WHERE "status" = 'pending';

-- 補卡單的預設簽核規則（1 關，即直屬主管）。
-- 關卡展開時找不到規則會直接失敗，既有環境若缺這一筆，升級後第一張補卡單就送不出去。
INSERT INTO "approval_flow_rules" ("id", "name", "request_type", "required_steps", "is_default", "created_at", "updated_at")
SELECT gen_random_uuid(), '預設補卡簽核', 'missing_punch', 1, true, NOW(), NOW()
WHERE NOT EXISTS (
  SELECT 1 FROM "approval_flow_rules" WHERE "request_type" = 'missing_punch' AND "is_default" = true
);
