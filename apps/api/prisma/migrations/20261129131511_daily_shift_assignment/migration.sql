-- CreateTable
CREATE TABLE "daily_shift_assignments" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "work_date" DATE NOT NULL,
    "work_schedule_id" UUID NOT NULL,
    "assigned_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "daily_shift_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shift_editor_departments" (
    "user_id" UUID NOT NULL,
    "department_id" UUID NOT NULL,
    "granted_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shift_editor_departments_pkey" PRIMARY KEY ("user_id","department_id")
);

-- CreateTable
CREATE TABLE "shift_transition_rules" (
    "id" UUID NOT NULL,
    "from_schedule_id" UUID NOT NULL,
    "to_schedule_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shift_transition_rules_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "daily_shift_assignments_work_date_idx" ON "daily_shift_assignments"("work_date");

-- CreateIndex
CREATE INDEX "daily_shift_assignments_work_schedule_id_idx" ON "daily_shift_assignments"("work_schedule_id");

-- CreateIndex
CREATE UNIQUE INDEX "daily_shift_assignments_user_id_work_date_key" ON "daily_shift_assignments"("user_id", "work_date");

-- CreateIndex
CREATE INDEX "shift_editor_departments_department_id_idx" ON "shift_editor_departments"("department_id");

-- CreateIndex
CREATE INDEX "shift_transition_rules_to_schedule_id_idx" ON "shift_transition_rules"("to_schedule_id");

-- CreateIndex
CREATE UNIQUE INDEX "shift_transition_rules_from_schedule_id_to_schedule_id_key" ON "shift_transition_rules"("from_schedule_id", "to_schedule_id");

-- AddForeignKey
ALTER TABLE "daily_shift_assignments" ADD CONSTRAINT "daily_shift_assignments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "daily_shift_assignments" ADD CONSTRAINT "daily_shift_assignments_work_schedule_id_fkey" FOREIGN KEY ("work_schedule_id") REFERENCES "work_schedules"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "daily_shift_assignments" ADD CONSTRAINT "daily_shift_assignments_assigned_by_id_fkey" FOREIGN KEY ("assigned_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shift_editor_departments" ADD CONSTRAINT "shift_editor_departments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shift_editor_departments" ADD CONSTRAINT "shift_editor_departments_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shift_editor_departments" ADD CONSTRAINT "shift_editor_departments_granted_by_id_fkey" FOREIGN KEY ("granted_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shift_transition_rules" ADD CONSTRAINT "shift_transition_rules_from_schedule_id_fkey" FOREIGN KEY ("from_schedule_id") REFERENCES "work_schedules"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shift_transition_rules" ADD CONSTRAINT "shift_transition_rules_to_schedule_id_fkey" FOREIGN KEY ("to_schedule_id") REFERENCES "work_schedules"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

