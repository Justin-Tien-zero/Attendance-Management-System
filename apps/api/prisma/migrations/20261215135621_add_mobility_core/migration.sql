-- CreateTable
CREATE TABLE "mobility_playbooks" (
    "id" UUID NOT NULL,
    "origin_country" VARCHAR(2) NOT NULL,
    "host_country" VARCHAR(2) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mobility_playbooks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mobility_playbook_versions" (
    "id" UUID NOT NULL,
    "playbook_id" UUID NOT NULL,
    "effective_from" DATE NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'published',
    "source_file" VARCHAR(500),
    "imported_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mobility_playbook_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mobility_step_templates" (
    "id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "code" VARCHAR(100) NOT NULL,
    "anchor_event" VARCHAR(30) NOT NULL,
    "offset_value" INTEGER NOT NULL,
    "offset_unit" VARCHAR(10) NOT NULL,
    "applies_to" VARCHAR(20)[],
    "scope" VARCHAR(20) NOT NULL,
    "deadline_kind" VARCHAR(20) NOT NULL,
    "owner" VARCHAR(20) NOT NULL,
    "requires_evidence" BOOLEAN NOT NULL,
    "legal_basis" VARCHAR(500),
    "texts" JSONB NOT NULL,
    "sort_order" INTEGER NOT NULL,

    CONSTRAINT "mobility_step_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mobility_step_dependencies" (
    "step_id" UUID NOT NULL,
    "depends_on_step_id" UUID NOT NULL,

    CONSTRAINT "mobility_step_dependencies_pkey" PRIMARY KEY ("step_id","depends_on_step_id")
);

-- CreateTable
CREATE TABLE "mobility_cases" (
    "id" UUID NOT NULL,
    "assignee_id" UUID NOT NULL,
    "origin_country" VARCHAR(2) NOT NULL,
    "host_country" VARCHAR(2) NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'active',
    "cohort" VARCHAR(100),
    "created_by_id" UUID,
    "closed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "mobility_cases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mobility_case_members" (
    "id" UUID NOT NULL,
    "case_id" UUID NOT NULL,
    "relation" VARCHAR(20) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "user_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mobility_case_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mobility_case_events" (
    "id" UUID NOT NULL,
    "case_id" UUID NOT NULL,
    "type" VARCHAR(30) NOT NULL,
    "occurred_on" DATE NOT NULL,
    "occurred_minute" INTEGER,
    "playbook_version_id" UUID NOT NULL,
    "recorded_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "mobility_case_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mobility_case_event_members" (
    "event_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,

    CONSTRAINT "mobility_case_event_members_pkey" PRIMARY KEY ("event_id","member_id")
);

-- CreateTable
CREATE TABLE "mobility_tasks" (
    "id" UUID NOT NULL,
    "case_id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "member_id" UUID,
    "step_template_id" UUID NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'todo',
    "due_at" TIMESTAMPTZ(3) NOT NULL,
    "blocked_reason" VARCHAR(500),
    "completed_at" TIMESTAMPTZ(3),
    "completed_by_id" UUID,
    "reminder_sent_for" TIMESTAMPTZ(3),
    "overdue_notified_for" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "mobility_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mobility_task_dependencies" (
    "task_id" UUID NOT NULL,
    "depends_on_task_id" UUID NOT NULL,

    CONSTRAINT "mobility_task_dependencies_pkey" PRIMARY KEY ("task_id","depends_on_task_id")
);

-- CreateTable
CREATE TABLE "mobility_task_activities" (
    "id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "actor_id" UUID,
    "from_status" VARCHAR(20),
    "to_status" VARCHAR(20) NOT NULL,
    "reason" VARCHAR(500),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mobility_task_activities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mobility_evidence" (
    "id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "file_name" VARCHAR(255) NOT NULL,
    "stored_name" VARCHAR(255) NOT NULL,
    "mime_type" VARCHAR(100) NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "uploaded_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mobility_evidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mobility_coordinator_countries" (
    "user_id" UUID NOT NULL,
    "country_code" VARCHAR(2) NOT NULL,
    "granted_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mobility_coordinator_countries_pkey" PRIMARY KEY ("user_id","country_code")
);

-- CreateIndex
CREATE UNIQUE INDEX "mobility_playbooks_origin_country_host_country_key" ON "mobility_playbooks"("origin_country", "host_country");

-- CreateIndex
CREATE UNIQUE INDEX "mobility_playbook_versions_playbook_id_effective_from_key" ON "mobility_playbook_versions"("playbook_id", "effective_from");

-- CreateIndex
CREATE UNIQUE INDEX "mobility_step_templates_version_id_code_key" ON "mobility_step_templates"("version_id", "code");

-- CreateIndex
CREATE INDEX "mobility_step_dependencies_depends_on_step_id_idx" ON "mobility_step_dependencies"("depends_on_step_id");

-- CreateIndex
CREATE INDEX "mobility_cases_assignee_id_idx" ON "mobility_cases"("assignee_id");

-- CreateIndex
CREATE INDEX "mobility_cases_host_country_status_idx" ON "mobility_cases"("host_country", "status");

-- CreateIndex
CREATE INDEX "mobility_case_members_case_id_idx" ON "mobility_case_members"("case_id");

-- CreateIndex
CREATE INDEX "mobility_case_events_case_id_idx" ON "mobility_case_events"("case_id");

-- CreateIndex
CREATE INDEX "mobility_case_events_playbook_version_id_idx" ON "mobility_case_events"("playbook_version_id");

-- CreateIndex
CREATE INDEX "mobility_case_event_members_member_id_idx" ON "mobility_case_event_members"("member_id");

-- CreateIndex
CREATE INDEX "mobility_tasks_case_id_idx" ON "mobility_tasks"("case_id");

-- CreateIndex
CREATE INDEX "mobility_tasks_event_id_idx" ON "mobility_tasks"("event_id");

-- CreateIndex
CREATE INDEX "mobility_tasks_member_id_idx" ON "mobility_tasks"("member_id");

-- CreateIndex
CREATE INDEX "mobility_tasks_step_template_id_idx" ON "mobility_tasks"("step_template_id");

-- CreateIndex
CREATE INDEX "mobility_tasks_status_due_at_idx" ON "mobility_tasks"("status", "due_at");

-- CreateIndex
CREATE INDEX "mobility_task_dependencies_depends_on_task_id_idx" ON "mobility_task_dependencies"("depends_on_task_id");

-- CreateIndex
CREATE INDEX "mobility_task_activities_task_id_created_at_idx" ON "mobility_task_activities"("task_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "mobility_evidence_stored_name_key" ON "mobility_evidence"("stored_name");

-- CreateIndex
CREATE INDEX "mobility_evidence_task_id_idx" ON "mobility_evidence"("task_id");

-- CreateIndex
CREATE INDEX "mobility_coordinator_countries_country_code_idx" ON "mobility_coordinator_countries"("country_code");

-- AddForeignKey
ALTER TABLE "mobility_playbook_versions" ADD CONSTRAINT "mobility_playbook_versions_playbook_id_fkey" FOREIGN KEY ("playbook_id") REFERENCES "mobility_playbooks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mobility_step_templates" ADD CONSTRAINT "mobility_step_templates_version_id_fkey" FOREIGN KEY ("version_id") REFERENCES "mobility_playbook_versions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mobility_step_dependencies" ADD CONSTRAINT "mobility_step_dependencies_step_id_fkey" FOREIGN KEY ("step_id") REFERENCES "mobility_step_templates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mobility_step_dependencies" ADD CONSTRAINT "mobility_step_dependencies_depends_on_step_id_fkey" FOREIGN KEY ("depends_on_step_id") REFERENCES "mobility_step_templates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mobility_cases" ADD CONSTRAINT "mobility_cases_assignee_id_fkey" FOREIGN KEY ("assignee_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mobility_cases" ADD CONSTRAINT "mobility_cases_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mobility_case_members" ADD CONSTRAINT "mobility_case_members_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "mobility_cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mobility_case_members" ADD CONSTRAINT "mobility_case_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mobility_case_events" ADD CONSTRAINT "mobility_case_events_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "mobility_cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mobility_case_events" ADD CONSTRAINT "mobility_case_events_playbook_version_id_fkey" FOREIGN KEY ("playbook_version_id") REFERENCES "mobility_playbook_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mobility_case_events" ADD CONSTRAINT "mobility_case_events_recorded_by_id_fkey" FOREIGN KEY ("recorded_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mobility_case_event_members" ADD CONSTRAINT "mobility_case_event_members_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "mobility_case_events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mobility_case_event_members" ADD CONSTRAINT "mobility_case_event_members_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "mobility_case_members"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mobility_tasks" ADD CONSTRAINT "mobility_tasks_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "mobility_cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mobility_tasks" ADD CONSTRAINT "mobility_tasks_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "mobility_case_events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mobility_tasks" ADD CONSTRAINT "mobility_tasks_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "mobility_case_members"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mobility_tasks" ADD CONSTRAINT "mobility_tasks_step_template_id_fkey" FOREIGN KEY ("step_template_id") REFERENCES "mobility_step_templates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mobility_tasks" ADD CONSTRAINT "mobility_tasks_completed_by_id_fkey" FOREIGN KEY ("completed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mobility_task_dependencies" ADD CONSTRAINT "mobility_task_dependencies_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "mobility_tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mobility_task_dependencies" ADD CONSTRAINT "mobility_task_dependencies_depends_on_task_id_fkey" FOREIGN KEY ("depends_on_task_id") REFERENCES "mobility_tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mobility_task_activities" ADD CONSTRAINT "mobility_task_activities_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "mobility_tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mobility_task_activities" ADD CONSTRAINT "mobility_task_activities_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mobility_evidence" ADD CONSTRAINT "mobility_evidence_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "mobility_tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mobility_evidence" ADD CONSTRAINT "mobility_evidence_uploaded_by_id_fkey" FOREIGN KEY ("uploaded_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mobility_coordinator_countries" ADD CONSTRAINT "mobility_coordinator_countries_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mobility_coordinator_countries" ADD CONSTRAINT "mobility_coordinator_countries_granted_by_id_fkey" FOREIGN KEY ("granted_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

