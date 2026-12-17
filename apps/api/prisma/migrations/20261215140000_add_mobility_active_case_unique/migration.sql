-- 每位外派者最多一件進行中的外派案件。
-- Prisma schema 無法表達 partial unique index，因此以手寫 migration 建立；
-- 已結案的案件不受限制，外派者日後可再有新的案件。
CREATE UNIQUE INDEX "mobility_cases_one_active_per_assignee"
  ON "mobility_cases" ("assignee_id")
  WHERE "status" = 'active';
