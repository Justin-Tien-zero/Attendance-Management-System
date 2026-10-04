-- 簽核路徑關卡的擁有者必須恰有一個：部門或員工。
--
-- Prisma schema 表達不出這個條件，只能寫在這裡。手寫而非由 migrate diff 產生，
-- 因此日後若有人重新產生 migration，這段不會自動出現——改動 approval_path_steps
-- 的結構時務必確認本約束仍在。
ALTER TABLE "approval_path_steps"
  ADD CONSTRAINT "approval_path_steps_single_owner"
  CHECK (("department_id" IS NULL) <> ("user_id" IS NULL));
