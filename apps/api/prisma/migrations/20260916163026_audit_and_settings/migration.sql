-- CreateTable
CREATE TABLE "audit_logs" (
    "id" UUID NOT NULL,
    "actor_id" UUID,
    "action" VARCHAR(50) NOT NULL,
    "entity_type" VARCHAR(50) NOT NULL,
    "entity_id" UUID,
    "before" JSONB,
    "after" JSONB,
    "reason" VARCHAR(500),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "email_logs" (
    "id" UUID NOT NULL,
    "recipient" VARCHAR(255) NOT NULL,
    "template" VARCHAR(50) NOT NULL,
    "locale" VARCHAR(10) NOT NULL,
    "status" VARCHAR(20) NOT NULL,
    "error_message" VARCHAR(1000),
    "attempt_count" INTEGER NOT NULL DEFAULT 1,
    "related_request_type" VARCHAR(20),
    "related_request_id" UUID,
    "sent_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "email_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "system_settings" (
    "id" VARCHAR(20) NOT NULL DEFAULT 'singleton',
    "annual_leave_expiry_mode" VARCHAR(20) NOT NULL DEFAULT 'defer',
    "comp_off_valid_months" INTEGER NOT NULL DEFAULT 6,
    "overtime_daily_limit_minutes" INTEGER NOT NULL DEFAULT 240,
    "overtime_monthly_limit_minutes" INTEGER NOT NULL DEFAULT 2760,
    "overtime_max_future_days" INTEGER NOT NULL DEFAULT 30,
    "deputy_required" BOOLEAN NOT NULL DEFAULT true,
    "deputy_required_threshold_minutes" INTEGER NOT NULL DEFAULT 480,
    "updated_by_id" UUID,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "system_settings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "audit_logs_entity_type_entity_id_idx" ON "audit_logs"("entity_type", "entity_id");

-- CreateIndex
CREATE INDEX "audit_logs_actor_id_created_at_idx" ON "audit_logs"("actor_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_logs_created_at_idx" ON "audit_logs"("created_at");

-- CreateIndex
CREATE INDEX "email_logs_status_created_at_idx" ON "email_logs"("status", "created_at");

-- CreateIndex
CREATE INDEX "email_logs_recipient_idx" ON "email_logs"("recipient");

-- CreateIndex
CREATE INDEX "email_logs_related_request_type_related_request_id_idx" ON "email_logs"("related_request_type", "related_request_id");

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "system_settings" ADD CONSTRAINT "system_settings_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

