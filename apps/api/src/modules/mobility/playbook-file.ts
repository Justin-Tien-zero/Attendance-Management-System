import {
  ALL_MOBILITY_ANCHOR_EVENTS,
  ALL_MOBILITY_DEADLINE_KINDS,
  ALL_MOBILITY_OFFSET_UNITS,
  ALL_MOBILITY_RELATIONS,
  ALL_MOBILITY_STEP_OWNERS,
  ALL_MOBILITY_STEP_SCOPES,
  isoDateSchema,
} from '@ams/shared';
import { JSON_SCHEMA, load } from 'js-yaml';
import { z } from 'zod';

/**
 * 手冊檔案的解析與形狀驗證。
 *
 * 一個檔案是一本手冊的一個版本，以 YAML 撰寫、納入版控。這裡只負責「讀得懂」：
 * 語法、欄位齊全、列舉值合法。步驟之間的語意（相依、語系、法源）由 playbook-validate 檢核。
 */

const enumOf = <T extends string>(values: readonly T[]) => z.enum(values as [T, ...T[]]);

const stepTextSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    description: z.string().trim().min(1).max(4000).optional(),
  })
  .strict();

export const playbookStepFileSchema = z
  .object({
    code: z
      .string()
      .regex(/^[a-z0-9][a-z0-9_.-]*$/, '步驟代碼只能使用小寫英數、底線、點與連字號')
      .max(100),
    anchor: enumOf(ALL_MOBILITY_ANCHOR_EVENTS),
    offset: z
      .object({
        value: z.number().int(),
        unit: enumOf(ALL_MOBILITY_OFFSET_UNITS),
      })
      .strict(),
    appliesTo: z
      .array(enumOf(ALL_MOBILITY_RELATIONS))
      .min(1)
      .refine((v) => new Set(v).size === v.length, '適用對象不可重複'),
    scope: enumOf(ALL_MOBILITY_STEP_SCOPES),
    deadline: enumOf(ALL_MOBILITY_DEADLINE_KINDS),
    owner: enumOf(ALL_MOBILITY_STEP_OWNERS),
    requiresEvidence: z.boolean().default(false),
    legalBasis: z.string().trim().min(1).max(500).optional(),
    /** 草擬中、法源與期限尚未經審閱者查證。仍有此標記的檔案匯入不了 */
    needsReview: z.boolean().default(false),
    dependsOn: z.array(z.string()).default([]),
    /** 以語系代碼為鍵；是否涵蓋所有支援語系由語意檢核負責，才能一次列出所有缺漏 */
    texts: z.record(z.string(), stepTextSchema),
  })
  .strict();
export type PlaybookStepFile = z.infer<typeof playbookStepFileSchema>;

export const playbookFileSchema = z
  .object({
    origin: z.string().regex(/^[A-Z]{2}$/, '國家代碼須為二位大寫字母'),
    host: z.string().regex(/^[A-Z]{2}$/, '國家代碼須為二位大寫字母'),
    effectiveFrom: isoDateSchema,
    steps: z.array(playbookStepFileSchema).min(1),
  })
  .strict();
export type PlaybookFile = z.infer<typeof playbookFileSchema>;

export interface PlaybookFileError {
  /** 欄位路徑，例如 steps.3.offset.unit；語法錯誤時為空字串 */
  path: string;
  message: string;
}

export type ParsePlaybookResult =
  { ok: true; file: PlaybookFile } | { ok: false; errors: PlaybookFileError[] };

/**
 * 解析手冊檔案的文字內容。
 *
 * 以 JSON schema 解析 YAML：預設的 schema 會把 `2027-01-01` 轉成 Date、
 * 把某些未加引號的字轉成布林，JSON schema 只認 true / false / null / 數字，
 * 其餘一律保留為字串，交給 zod 以明確的格式驗證。
 */
export function parsePlaybookFile(text: string): ParsePlaybookResult {
  let raw: unknown;
  try {
    raw = load(text, { schema: JSON_SCHEMA });
  } catch (error) {
    return { ok: false, errors: [{ path: '', message: (error as Error).message }] };
  }

  const result = playbookFileSchema.safeParse(raw);
  if (result.success) return { ok: true, file: result.data };
  return {
    ok: false,
    errors: result.error.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    })),
  };
}
