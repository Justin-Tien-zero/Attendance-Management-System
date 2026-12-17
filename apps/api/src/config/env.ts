import { localeSchema } from '@ams/shared';
import { z } from 'zod';

/**
 * 環境變數契約。
 *
 * 設計原則：所有設定一律來自環境變數，缺漏或格式不合法時於啟動階段直接失敗並
 * 指出變數名稱，絕不以預設值靜默啟動。只有「有合理中性預設、且填錯不會造成
 * 安全或資料問題」的項目才給 default（例如連接埠、TTL 分鐘數）。
 * 密鑰、連線字串、帳密這類項目一律為必填。
 */

const nonEmpty = (name: string) =>
  z
    .string({ required_error: `${name} 為必填` })
    .trim()
    .min(1, `${name} 不可為空字串`);

/** 將 "1"/"true"/"yes" 等值解析為布林。 */
const booleanish = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.enum(['true', 'false', '1', '0', 'yes', 'no']))
  .transform((v) => v === 'true' || v === '1' || v === 'yes');

/** 以 coerce 解析整數並限制範圍。 */
const intIn = (min: number, max: number) => z.coerce.number().int().min(min).max(max);

const portNumber = intIn(1, 65535);

export const envSchema = z
  .object({
    // 執行環境
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    APP_TIMEZONE: nonEmpty('APP_TIMEZONE').default('Asia/Taipei'),
    // 允許值取自共用的語系清單，新增語系時不必回頭改這裡
    DEFAULT_LOCALE: localeSchema.default('zh-TW'),

    // 資料庫
    DATABASE_URL: nonEmpty('DATABASE_URL').refine(
      (v) => v.startsWith('postgres://') || v.startsWith('postgresql://'),
      'DATABASE_URL 必須是 postgres:// 或 postgresql:// 開頭的連線字串',
    ),
    TEST_DATABASE_URL: z.string().trim().optional(),

    // API 服務
    API_PORT: portNumber.default(4000),
    APP_BASE_URL: nonEmpty('APP_BASE_URL').url('APP_BASE_URL 必須是合法網址'),

    /*
     * 前端靜態產物的目錄。設了才啟用「單一服務」模式：同一個 Express
     * 同時供應 API 與前端，前後端共用一個來源。
     *
     * 這是刻意選擇而非權宜：認證憑證走 httpOnly cookie 且為 sameSite=lax，
     * 跨站請求不會帶上它。前後端拆成兩個網域就得改用 sameSite=none 的
     * 第三方 cookie，而那正是各家瀏覽器的隱私設定逐步封鎖的東西。
     *
     * 未設定時完全不啟用，本機開發仍由 Vite dev server 提供前端。
     */
    WEB_DIST_DIR: z.string().trim().optional(),

    // 認證
    JWT_ACCESS_SECRET: nonEmpty('JWT_ACCESS_SECRET').min(
      32,
      'JWT_ACCESS_SECRET 長度至少需 32 字元',
    ),
    JWT_REFRESH_SECRET: nonEmpty('JWT_REFRESH_SECRET').min(
      32,
      'JWT_REFRESH_SECRET 長度至少需 32 字元',
    ),
    ACCESS_TOKEN_TTL_MINUTES: intIn(1, 1440).default(15),
    REFRESH_TOKEN_TTL_DAYS: intIn(1, 365).default(7),
    PASSWORD_MIN_LENGTH: intIn(6, 128).default(8),
    LOGIN_MAX_ATTEMPTS: intIn(1, 100).default(5),
    LOGIN_LOCKOUT_MINUTES: intIn(1, 1440).default(15),
    PASSWORD_RESET_TTL_HOURS: intIn(1, 168).default(2),

    // 預設管理者（seed 使用）
    DEFAULT_ADMIN_EMAIL: nonEmpty('DEFAULT_ADMIN_EMAIL').email(
      'DEFAULT_ADMIN_EMAIL 必須是合法信箱',
    ),
    DEFAULT_ADMIN_PASSWORD: nonEmpty('DEFAULT_ADMIN_PASSWORD'),
    DEFAULT_ADMIN_NAME: nonEmpty('DEFAULT_ADMIN_NAME').default('系統管理員'),
    DEFAULT_ADMIN_EMPLOYEE_NO: nonEmpty('DEFAULT_ADMIN_EMPLOYEE_NO').default('A0001'),

    /*
     * 郵件
     *
     * 管道以 MAIL_PROVIDER 明確選定，不以「有沒有金鑰」隱式判斷——隱式切換會讓
     * 金鑰變數名打錯時靜默退回 SMTP，而在封鎖 SMTP 連接埠的部署平台上，
     * 那等於寄不出任何信卻看不出原因。選定後該管道的必要變數才成為必填，
     * 缺漏時於啟動階段失敗並指出變數名稱（見下方 superRefine）。
     */
    MAIL_PROVIDER: z.enum(['smtp', 'resend']).default('smtp'),
    /** MAIL_PROVIDER=resend 時必填 */
    RESEND_API_KEY: z.string().trim().optional(),
    /** 單次寄送的等待上限。逾時視為該次寄送失敗並記錄，不得無限期等待 */
    MAIL_TIMEOUT_MS: intIn(1000, 120_000).default(10_000),

    /** MAIL_PROVIDER=smtp 時必填 */
    SMTP_HOST: z.string().trim().optional(),
    SMTP_PORT: portNumber.default(1025),
    SMTP_SECURE: booleanish.default('false'),
    SMTP_USER: z.string().trim().default(''),
    SMTP_PASSWORD: z.string().default(''),
    MAIL_FROM_NAME: nonEmpty('MAIL_FROM_NAME').default('Attendance Management System'),
    MAIL_FROM_ADDRESS: nonEmpty('MAIL_FROM_ADDRESS').email('MAIL_FROM_ADDRESS 必須是合法信箱'),

    // 附件
    UPLOAD_DIR: nonEmpty('UPLOAD_DIR').default('/app/uploads'),
    UPLOAD_MAX_BYTES: intIn(1024, 1024 * 1024 * 1024).default(10 * 1024 * 1024),
    UPLOAD_ALLOWED_MIME_TYPES: nonEmpty('UPLOAD_ALLOWED_MIME_TYPES')
      .default('image/jpeg,image/png,image/webp,application/pdf')
      .transform((v) =>
        v
          .split(',')
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean),
      )
      .pipe(z.array(z.string()).min(1, 'UPLOAD_ALLOWED_MIME_TYPES 至少需一種類型')),

    /*
     * 手冊問答
     *
     * 與寄信管道同一套作法：供應商以明確的列舉選定，不以「有沒有金鑰」推測。
     * 隱式判斷會讓金鑰變數名打錯時靜默退回另一條路，而「問答一直說服務不可用」
     * 這種症狀查起來會指向網路或供應商，不會有人想到是變數名少了一個字母。
     *
     * `none` 表示不啟用問答：缺少金鑰時服務仍可啟動，只是該功能回報語料未就緒。
     * 問答是附加功能，不該讓整個出缺勤系統因為它的設定缺漏而無法上線。
     */
    HANDBOOK_PROVIDER: z.enum(['none', 'voyage', 'openai']).default('none'),
    /** HANDBOOK_PROVIDER=voyage 時必填。MongoDB Atlas 的 model API key */
    VOYAGE_API_KEY: z.string().trim().optional(),
    /** HANDBOOK_PROVIDER 或 HANDBOOK_ANSWER_PROVIDER 為 openai 時必填 */
    OPENAI_API_KEY: z.string().trim().optional(),
    /**
     * 留空時各供應商各自取用其預設模型。
     *
     * 不給跨供應商的共用預設值：text-embedding-3-small 送進 Voyage 只會換來一個
     * 「模型不存在」，而那個錯誤不會讓人想到是預設值沒跟著供應商換。
     */
    HANDBOOK_EMBEDDING_MODEL: z.string().trim().optional(),

    /*
     * 作答的供應商與嵌入分開設定。
     *
     * 兩者本來就是不同的工作：嵌入要的是穩定的向量空間，作答要的是指令遵循
     * ——尤其是「手冊沒寫就說沒寫」。沒有理由強迫它們用同一家。
     */
    HANDBOOK_ANSWER_PROVIDER: z.enum(['openai', 'anthropic']).default('anthropic'),
    /** HANDBOOK_ANSWER_PROVIDER=anthropic 時必填 */
    ANTHROPIC_API_KEY: z.string().trim().optional(),
    /** 留空時各供應商各自取用其預設模型 */
    HANDBOOK_ANSWER_MODEL: z.string().trim().optional(),
    /** 單次提問的等待上限。使用者在等結果，不能無限期等下去 */
    HANDBOOK_TIMEOUT_MS: intIn(1000, 120_000).default(20_000),
    /** 每次提問取回的區塊數 */
    HANDBOOK_TOP_K: intIn(1, 20).default(5),

    // 匯出
    EXPORT_MAX_ROWS: intIn(1, 1_000_000).default(10_000),

    // 排程
    BALANCE_MAINTENANCE_CRON: nonEmpty('BALANCE_MAINTENANCE_CRON').default('0 2 * * *'),
    // 每小時判定一次：以小時計的期限（印度 24 小時）每天判定一次會整天看不到
    MOBILITY_NOTIFY_CRON: nonEmpty('MOBILITY_NOTIFY_CRON').default('15 * * * *'),
    SCHEDULER_ENABLED: booleanish.default('true'),
  })
  .superRefine((value, ctx) => {
    if (value.JWT_ACCESS_SECRET === value.JWT_REFRESH_SECRET) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['JWT_REFRESH_SECRET'],
        message: 'JWT_REFRESH_SECRET 不可與 JWT_ACCESS_SECRET 相同',
      });
    }
    if (value.NODE_ENV === 'production' && value.SMTP_HOST === 'mailpit') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['SMTP_HOST'],
        message: '正式環境不可使用開發用收信匣 mailpit，請設定真實 SMTP 主機',
      });
    }

    // 選定的管道才要求其必要設定。缺漏時在這裡失敗，而不是等到寄第一封信才爆炸
    if (value.MAIL_PROVIDER === 'smtp' && !value.SMTP_HOST) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['SMTP_HOST'],
        message: 'MAIL_PROVIDER 為 smtp 時 SMTP_HOST 為必填',
      });
    }
    if (value.MAIL_PROVIDER === 'resend' && !value.RESEND_API_KEY) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['RESEND_API_KEY'],
        message: 'MAIL_PROVIDER 為 resend 時 RESEND_API_KEY 為必填',
      });
    }
    if (value.HANDBOOK_PROVIDER === 'openai' && !value.OPENAI_API_KEY) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['OPENAI_API_KEY'],
        message: 'HANDBOOK_PROVIDER 為 openai 時 OPENAI_API_KEY 為必填',
      });
    }
    if (value.HANDBOOK_PROVIDER === 'voyage' && !value.VOYAGE_API_KEY) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['VOYAGE_API_KEY'],
        message: 'HANDBOOK_PROVIDER 為 voyage 時 VOYAGE_API_KEY 為必填',
      });
    }
    // 作答的金鑰只在問答啟用時才要求：HANDBOOK_PROVIDER=none 時整個功能關閉
    if (value.HANDBOOK_PROVIDER !== 'none') {
      if (value.HANDBOOK_ANSWER_PROVIDER === 'anthropic' && !value.ANTHROPIC_API_KEY) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['ANTHROPIC_API_KEY'],
          message: 'HANDBOOK_ANSWER_PROVIDER 為 anthropic 時 ANTHROPIC_API_KEY 為必填',
        });
      }
      if (value.HANDBOOK_ANSWER_PROVIDER === 'openai' && !value.OPENAI_API_KEY) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['OPENAI_API_KEY'],
          message: 'HANDBOOK_ANSWER_PROVIDER 為 openai 時 OPENAI_API_KEY 為必填',
        });
      }
    }
  });

export type Env = z.infer<typeof envSchema>;

/** 單一環境變數的驗證問題。 */
export interface EnvIssue {
  variable: string;
  message: string;
}

/** 環境變數驗證失敗。訊息中一定會列出出問題的變數名稱。 */
export class EnvValidationError extends Error {
  readonly issues: EnvIssue[];

  constructor(issues: EnvIssue[]) {
    const detail = issues.map((i) => `  - ${i.variable}: ${i.message}`).join('\n');
    super(`環境變數設定不正確，服務無法啟動：\n${detail}`);
    this.name = 'EnvValidationError';
    this.issues = issues;
  }
}

/**
 * 解析並驗證環境變數。
 *
 * @throws {EnvValidationError} 任一必要變數缺漏或格式不合法時拋出，
 *   `issues` 逐項列出變數名稱，訊息中亦包含變數名稱。
 */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  // 空字串一律視為未提供，避免 `FOO=` 被當成合法的空值而略過必填檢查。
  const normalized: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) {
    if (typeof value === 'string' && value.trim() !== '') normalized[key] = value;
  }

  const result = envSchema.safeParse(normalized);
  if (result.success) return result.data;

  const issues: EnvIssue[] = result.error.issues.map((issue) => ({
    variable: issue.path.length > 0 ? String(issue.path[0]) : '(未知變數)',
    message: issue.message,
  }));
  throw new EnvValidationError(issues);
}

let cached: Env | null = null;

/** 取得已驗證的環境設定（首次呼叫時解析並快取）。 */
export function getEnv(): Env {
  if (cached === null) cached = loadEnv();
  return cached;
}

/** 僅供測試使用：清除快取。 */
export function resetEnvCache(): void {
  cached = null;
}
