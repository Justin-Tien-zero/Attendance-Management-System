-- CreateTable
CREATE TABLE "leave_types" (
    "id" UUID NOT NULL,
    "code" VARCHAR(50) NOT NULL,
    "is_system" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "deducts_balance" BOOLEAN NOT NULL DEFAULT true,
    "requires_attachment" BOOLEAN NOT NULL DEFAULT false,
    "minimum_unit_minutes" INTEGER NOT NULL DEFAULT 60,
    "required_days_in_advance" INTEGER NOT NULL DEFAULT 0,
    "custom_name" VARCHAR(100),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "leave_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_balances" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "leave_type_id" UUID NOT NULL,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "expires_at" DATE NOT NULL,
    "granted_minutes" INTEGER NOT NULL,
    "used_minutes" INTEGER NOT NULL DEFAULT 0,
    "source" VARCHAR(30) NOT NULL,
    "is_deferred" BOOLEAN NOT NULL DEFAULT false,
    "deferred_at" TIMESTAMPTZ(3),
    "is_forfeited" BOOLEAN NOT NULL DEFAULT false,
    "forfeited_at" TIMESTAMPTZ(3),
    "forfeited_minutes" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "leave_balances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_balance_transactions" (
    "id" UUID NOT NULL,
    "balance_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "leave_type_id" UUID NOT NULL,
    "type" VARCHAR(30) NOT NULL,
    "delta_minutes" INTEGER NOT NULL,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reason" VARCHAR(500),
    "operator_id" UUID,
    "related_request_type" VARCHAR(20),
    "related_request_id" UUID,

    CONSTRAINT "leave_balance_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "annual_leave_tiers" (
    "id" UUID NOT NULL,
    "min_service_months" INTEGER NOT NULL,
    "max_service_months" INTEGER,
    "granted_days" INTEGER NOT NULL,
    "increment_days_per_year" INTEGER,
    "max_days" INTEGER,
    "effective_from" DATE NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "annual_leave_tiers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "leave_types_code_key" ON "leave_types"("code");

-- CreateIndex
CREATE INDEX "leave_types_is_active_idx" ON "leave_types"("is_active");

-- CreateIndex
CREATE INDEX "leave_balances_user_id_leave_type_id_is_forfeited_expires_a_idx" ON "leave_balances"("user_id", "leave_type_id", "is_forfeited", "expires_at");

-- CreateIndex
CREATE INDEX "leave_balances_expires_at_is_forfeited_idx" ON "leave_balances"("expires_at", "is_forfeited");

-- CreateIndex
CREATE INDEX "leave_balance_transactions_user_id_occurred_at_idx" ON "leave_balance_transactions"("user_id", "occurred_at");

-- CreateIndex
CREATE INDEX "leave_balance_transactions_balance_id_idx" ON "leave_balance_transactions"("balance_id");

-- CreateIndex
CREATE INDEX "leave_balance_transactions_related_request_type_related_req_idx" ON "leave_balance_transactions"("related_request_type", "related_request_id");

-- CreateIndex
CREATE INDEX "annual_leave_tiers_effective_from_idx" ON "annual_leave_tiers"("effective_from");

-- CreateIndex
CREATE UNIQUE INDEX "annual_leave_tiers_effective_from_min_service_months_key" ON "annual_leave_tiers"("effective_from", "min_service_months");

-- AddForeignKey
ALTER TABLE "leave_balances" ADD CONSTRAINT "leave_balances_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_balances" ADD CONSTRAINT "leave_balances_leave_type_id_fkey" FOREIGN KEY ("leave_type_id") REFERENCES "leave_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_balance_transactions" ADD CONSTRAINT "leave_balance_transactions_balance_id_fkey" FOREIGN KEY ("balance_id") REFERENCES "leave_balances"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_balance_transactions" ADD CONSTRAINT "leave_balance_transactions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_balance_transactions" ADD CONSTRAINT "leave_balance_transactions_leave_type_id_fkey" FOREIGN KEY ("leave_type_id") REFERENCES "leave_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
