import type { PrismaClient } from '@prisma/client';
import type { Express } from 'express';
import { createApp } from '../app';
import type { Env } from '../config/env';
import { createLogger } from '../lib/logger';
import type { HandbookPorts } from '../modules/handbook/create-ports';
import { RecordingMailer } from '../modules/mail/mailer';
import { getTestPrisma } from './db';
import { testEnv } from './env-fixture';

/**
 * 整合測試用的應用實例。
 *
 * 連到測試資料庫、注入不實際寄送的寄信管道，讓測試能斷言
 * 「這個流程應該寄出哪一封信」而不真的送出郵件。
 */
export interface TestApp {
  app: Express;
  prisma: PrismaClient;
  mailer: RecordingMailer;
  env: Env;
}

export function createTestApp(
  envOverrides: Partial<Record<string, string>> = {},
  handbookPorts: HandbookPorts | null = null,
): TestApp {
  const env = testEnv(envOverrides);
  const prisma = getTestPrisma();
  const mailer = new RecordingMailer();
  const logger = createLogger(env);
  const app = createApp({ env, logger, prisma, mailer, handbookPorts });
  return { app, prisma, mailer, env };
}

/** 從 set-cookie 標頭取出指定 cookie 的值。 */
export function cookieValue(headers: Record<string, unknown>, name: string): string | undefined {
  const raw = headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : [];
  for (const entry of list) {
    const match = new RegExp(`^${name}=([^;]*)`).exec(entry);
    if (match) return decodeURIComponent(match[1]!);
  }
  return undefined;
}

/** 將 set-cookie 標頭轉為可直接送出的 Cookie 標頭字串。 */
export function cookieHeader(headers: Record<string, unknown>): string {
  const raw = headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : [];
  return list.map((entry) => entry.split(';')[0]).join('; ');
}
