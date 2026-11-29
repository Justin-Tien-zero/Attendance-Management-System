-- 換班銜接的預設禁止組合：C 班（22:00–06:00）隔天不得接 A 班（06:00）、G 班與 G1 班（08:00）。
--
-- 依班別代碼 JOIN 而非寫死 id：班表由各環境的 seed 或管理者建立，id 各不相同。
-- 代碼不存在時 JOIN 不出資料，自然略過；全新環境此時尚無班表，改由 seed 補上相同的組合。
INSERT INTO "shift_transition_rules" ("id", "from_schedule_id", "to_schedule_id", "created_at")
SELECT gen_random_uuid(), f."id", t."id", NOW()
FROM "work_schedules" f
JOIN "work_schedules" t ON t."code" IN ('A', 'G', 'G1')
WHERE f."code" = 'C'
ON CONFLICT ("from_schedule_id", "to_schedule_id") DO NOTHING;
