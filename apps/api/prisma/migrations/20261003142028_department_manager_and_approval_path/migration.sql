-- DropIndex
DROP INDEX "users_termination_date_idx";

-- AlterTable
ALTER TABLE "departments" ADD COLUMN     "manager_id" UUID;

-- CreateTable
CREATE TABLE "approval_path_steps" (
    "id" UUID NOT NULL,
    "department_id" UUID,
    "user_id" UUID,
    "step_order" INTEGER NOT NULL,
    "approver_department_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "approval_path_steps_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "approval_path_steps_approver_department_id_idx" ON "approval_path_steps"("approver_department_id");

-- CreateIndex
CREATE UNIQUE INDEX "approval_path_steps_department_id_step_order_key" ON "approval_path_steps"("department_id", "step_order");

-- CreateIndex
CREATE UNIQUE INDEX "approval_path_steps_user_id_step_order_key" ON "approval_path_steps"("user_id", "step_order");

-- CreateIndex
CREATE INDEX "departments_manager_id_idx" ON "departments"("manager_id");

-- AddForeignKey
ALTER TABLE "departments" ADD CONSTRAINT "departments_manager_id_fkey" FOREIGN KEY ("manager_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_path_steps" ADD CONSTRAINT "approval_path_steps_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_path_steps" ADD CONSTRAINT "approval_path_steps_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_path_steps" ADD CONSTRAINT "approval_path_steps_approver_department_id_fkey" FOREIGN KEY ("approver_department_id") REFERENCES "departments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

