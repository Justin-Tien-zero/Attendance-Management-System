import { describe, expect, it } from 'vitest';
import { EnvValidationError, loadEnv } from './env';

/** 一組足以通過驗證的最小環境變數。 */
function validEnv(overrides: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  const base: Record<string, string> = {
    DATABASE_URL: 'postgresql://ams:pw@db:5432/ams?schema=public',
    APP_BASE_URL: 'http://localhost:3000',
    JWT_ACCESS_SECRET: 'a'.repeat(32),
    JWT_REFRESH_SECRET: 'b'.repeat(32),
    DEFAULT_ADMIN_EMAIL: 'admin@example.com',
    DEFAULT_ADMIN_PASSWORD: 'Admin1234',
    SMTP_HOST: 'mailpit',
    MAIL_FROM_ADDRESS: 'no-reply@example.com',
  };
  const merged: Record<string, string | undefined> = { ...base, ...overrides };
  for (const [key, value] of Object.entries(merged)) {
    if (value === undefined) delete merged[key];
  }
  return merged as NodeJS.ProcessEnv;
}

describe('loadEnv', () => {
  it('以完整設定解析成功並套用預設值', () => {
    const env = loadEnv(validEnv());
    expect(env.NODE_ENV).toBe('development');
    expect(env.API_PORT).toBe(4000);
    expect(env.ACCESS_TOKEN_TTL_MINUTES).toBe(15);
    expect(env.DEFAULT_LOCALE).toBe('zh-TW');
    expect(env.SMTP_SECURE).toBe(false);
    expect(env.SCHEDULER_ENABLED).toBe(true);
    expect(env.UPLOAD_ALLOWED_MIME_TYPES).toContain('application/pdf');
  });

  it('缺少 JWT 簽章密鑰時拋出錯誤並指出變數名稱', () => {
    expect(() => loadEnv(validEnv({ JWT_ACCESS_SECRET: undefined }))).toThrow(EnvValidationError);

    try {
      loadEnv(validEnv({ JWT_ACCESS_SECRET: undefined }));
      expect.unreachable('應該要拋出錯誤');
    } catch (error) {
      const err = error as EnvValidationError;
      expect(err.issues.map((i) => i.variable)).toContain('JWT_ACCESS_SECRET');
      expect(err.message).toContain('JWT_ACCESS_SECRET');
    }
  });

  it('空字串視為未提供，不會略過必填檢查', () => {
    try {
      loadEnv(validEnv({ JWT_ACCESS_SECRET: '   ' }));
      expect.unreachable('應該要拋出錯誤');
    } catch (error) {
      expect((error as EnvValidationError).issues.map((i) => i.variable)).toContain(
        'JWT_ACCESS_SECRET',
      );
    }
  });

  it('JWT 密鑰長度不足時指出該變數', () => {
    try {
      loadEnv(validEnv({ JWT_ACCESS_SECRET: 'too-short' }));
      expect.unreachable('應該要拋出錯誤');
    } catch (error) {
      const err = error as EnvValidationError;
      expect(err.issues.map((i) => i.variable)).toContain('JWT_ACCESS_SECRET');
      expect(err.message).toContain('32');
    }
  });

  it('兩組 JWT 密鑰相同時被拒絕', () => {
    const secret = 'c'.repeat(32);
    try {
      loadEnv(validEnv({ JWT_ACCESS_SECRET: secret, JWT_REFRESH_SECRET: secret }));
      expect.unreachable('應該要拋出錯誤');
    } catch (error) {
      expect((error as EnvValidationError).issues.map((i) => i.variable)).toContain(
        'JWT_REFRESH_SECRET',
      );
    }
  });

  it('一次列出所有缺漏的變數，而非只回報第一個', () => {
    try {
      loadEnv(validEnv({ JWT_ACCESS_SECRET: undefined, DATABASE_URL: undefined }));
      expect.unreachable('應該要拋出錯誤');
    } catch (error) {
      const variables = (error as EnvValidationError).issues.map((i) => i.variable);
      expect(variables).toContain('JWT_ACCESS_SECRET');
      expect(variables).toContain('DATABASE_URL');
    }
  });

  it('DATABASE_URL 非 postgres 連線字串時被拒絕', () => {
    try {
      loadEnv(validEnv({ DATABASE_URL: 'mysql://user:pw@db:3306/ams' }));
      expect.unreachable('應該要拋出錯誤');
    } catch (error) {
      expect((error as EnvValidationError).issues.map((i) => i.variable)).toContain('DATABASE_URL');
    }
  });

  it('正式環境不允許使用開發用收信匣', () => {
    try {
      loadEnv(validEnv({ NODE_ENV: 'production' }));
      expect.unreachable('應該要拋出錯誤');
    } catch (error) {
      expect((error as EnvValidationError).issues.map((i) => i.variable)).toContain('SMTP_HOST');
    }
  });

  it('.env.example 的內容可直接通過驗證', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    // vitest 的工作目錄為 apps/api，範本檔位於倉庫根目錄
    const raw = readFileSync(resolve(process.cwd(), '../../.env.example'), 'utf8');
    const parsed: Record<string, string> = {};
    for (const line of raw.split(/\r?\n/)) {
      const match = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);
      if (match) parsed[match[1]!] = match[2]!;
    }
    expect(() => loadEnv(parsed as NodeJS.ProcessEnv)).not.toThrow();
  });
});

describe('寄信管道的條件必填', () => {
  it('預設採用 smtp 並套用逾時預設值', () => {
    const env = loadEnv(validEnv());
    expect(env.MAIL_PROVIDER).toBe('smtp');
    expect(env.MAIL_TIMEOUT_MS).toBe(10_000);
  });

  it('選 smtp 但缺 SMTP_HOST 時拋出錯誤並指出變數名稱', () => {
    expect(() => loadEnv(validEnv({ SMTP_HOST: undefined }))).toThrow(EnvValidationError);
    try {
      loadEnv(validEnv({ SMTP_HOST: undefined }));
    } catch (error) {
      const issues = (error as EnvValidationError).issues;
      expect(issues.map((i) => i.variable)).toContain('SMTP_HOST');
    }
  });

  it('選 resend 但缺金鑰時拋出錯誤並指出變數名稱', () => {
    const source = validEnv({ MAIL_PROVIDER: 'resend', SMTP_HOST: undefined });
    expect(() => loadEnv(source)).toThrow(EnvValidationError);
    try {
      loadEnv(source);
    } catch (error) {
      const issues = (error as EnvValidationError).issues;
      expect(issues.map((i) => i.variable)).toContain('RESEND_API_KEY');
    }
  });

  it('選 resend 時不再要求 SMTP_HOST', () => {
    // SMTP 的設定在改用 HTTP 管道後不該繼續阻擋啟動
    const env = loadEnv(
      validEnv({ MAIL_PROVIDER: 'resend', RESEND_API_KEY: 're_test_key', SMTP_HOST: undefined }),
    );
    expect(env.MAIL_PROVIDER).toBe('resend');
    expect(env.RESEND_API_KEY).toBe('re_test_key');
    expect(env.SMTP_HOST).toBeUndefined();
  });

  it('逾時超出合理範圍時被拒絕', () => {
    expect(() => loadEnv(validEnv({ MAIL_TIMEOUT_MS: '0' }))).toThrow(EnvValidationError);
  });
});

describe('手冊問答的條件必填', () => {
  it('預設不啟用，且不要求任何金鑰', () => {
    /*
     * 問答是附加功能。缺少它的設定不該讓整個出缺勤系統無法啟動——
     * 打卡與簽核不依賴它。
     */
    const env = loadEnv(validEnv());
    expect(env.HANDBOOK_PROVIDER).toBe('none');
    expect(env.HANDBOOK_TOP_K).toBe(5);
    expect(env.HANDBOOK_TIMEOUT_MS).toBe(20_000);
  });

  it('選 openai 但缺金鑰時拋出錯誤並指出變數名稱', () => {
    const source = validEnv({ HANDBOOK_PROVIDER: 'openai' });
    expect(() => loadEnv(source)).toThrow(EnvValidationError);
    try {
      loadEnv(source);
    } catch (error) {
      expect((error as EnvValidationError).issues.map((i) => i.variable)).toContain(
        'OPENAI_API_KEY',
      );
    }
  });

  it('啟用問答時，作答供應商的金鑰也成為必填', () => {
    /*
     * 嵌入與作答是兩個外部服務。只給嵌入的金鑰就啟動，會在使用者提問時
     * 才發現作答沒有金鑰——設定缺漏應該在啟動階段就擋下。
     */
    const source = validEnv({ HANDBOOK_PROVIDER: 'openai', OPENAI_API_KEY: 'sk-test' });
    expect(() => loadEnv(source)).toThrow(EnvValidationError);
    try {
      loadEnv(source);
    } catch (error) {
      expect((error as EnvValidationError).issues.map((i) => i.variable)).toContain(
        'ANTHROPIC_API_KEY',
      );
    }
  });

  it('兩個供應商的金鑰齊備時解析成功，作答預設為 Claude', () => {
    const env = loadEnv(
      validEnv({
        HANDBOOK_PROVIDER: 'openai',
        OPENAI_API_KEY: 'sk-test',
        ANTHROPIC_API_KEY: 'sk-ant-test',
      }),
    );
    expect(env.HANDBOOK_PROVIDER).toBe('openai');
    expect(env.HANDBOOK_ANSWER_PROVIDER).toBe('anthropic');
    // 嵌入模型沒有跨供應商的共用預設值，由各實作自己決定
    expect(env.HANDBOOK_EMBEDDING_MODEL).toBeUndefined();
  });

  it('選 voyage 但缺金鑰時拋出錯誤並指出變數名稱', () => {
    const source = validEnv({ HANDBOOK_PROVIDER: 'voyage', ANTHROPIC_API_KEY: 'sk-ant-test' });
    try {
      loadEnv(source);
      expect.unreachable('應該拋出');
    } catch (error) {
      expect((error as EnvValidationError).issues.map((i) => i.variable)).toContain(
        'VOYAGE_API_KEY',
      );
    }
  });

  it('voyage 嵌入搭配 anthropic 作答時不要求 OpenAI 金鑰', () => {
    const env = loadEnv(
      validEnv({
        HANDBOOK_PROVIDER: 'voyage',
        VOYAGE_API_KEY: 'pa-test',
        ANTHROPIC_API_KEY: 'sk-ant-test',
      }),
    );
    expect(env.HANDBOOK_PROVIDER).toBe('voyage');
    expect(env.OPENAI_API_KEY).toBeUndefined();
  });

  it('作答可單獨切換為 openai，此時不要求 Anthropic 金鑰', () => {
    const env = loadEnv(
      validEnv({
        HANDBOOK_PROVIDER: 'openai',
        HANDBOOK_ANSWER_PROVIDER: 'openai',
        OPENAI_API_KEY: 'sk-test',
      }),
    );
    expect(env.HANDBOOK_ANSWER_PROVIDER).toBe('openai');
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
  });

  it('取回區塊數超出合理範圍時被拒絕', () => {
    expect(() => loadEnv(validEnv({ HANDBOOK_TOP_K: '0' }))).toThrow(EnvValidationError);
  });
});
