import type { PrismaClient } from '@prisma/client';
import type { Express } from 'express';
import request from 'supertest';
import { hashPassword } from '../lib/password';
import type { PlaybookFile, PlaybookStepFile } from '../modules/mobility/playbook-file';
import { importPlaybook } from '../modules/mobility/playbook-import';
import { cookieHeader } from './app-fixture';
import { createUser } from './factories';

/**
 * 外派整合測試用的手冊。
 *
 * 內容是為了覆蓋規則而設計的人造手冊，不是真實的法規內容：
 *   - 抵達前（負偏移）、以日與以小時計的期限
 *   - 以個人與以戶辦理、只適用於配偶或子女的步驟
 *   - 前置相依（個人對個人、個人對以戶）
 *   - 需要證明、負責方為承辦人或外部機構的步驟
 */

function texts(zh: string, en: string, ja: string): PlaybookStepFile['texts'] {
  return { 'zh-TW': { title: zh }, en: { title: en }, ja: { title: ja } };
}

function step(
  code: string,
  partial: Omit<
    PlaybookStepFile,
    'code' | 'requiresEvidence' | 'needsReview' | 'dependsOn' | 'texts'
  > &
    Partial<Pick<PlaybookStepFile, 'requiresEvidence' | 'dependsOn' | 'texts'>>,
): PlaybookStepFile {
  return {
    code,
    requiresEvidence: false,
    needsReview: false,
    dependsOn: [],
    texts: texts(`步驟 ${code}`, `Step ${code}`, `手続き ${code}`),
    ...partial,
  };
}

const ALL = ['self', 'spouse', 'child'] as PlaybookStepFile['appliesTo'];

export function jpPlaybook(effectiveFrom = '2027-01-01'): PlaybookFile {
  return {
    origin: 'TW',
    host: 'JP',
    effectiveFrom,
    steps: [
      step('pre.coe', {
        anchor: 'arrival',
        offset: { value: -60, unit: 'day' },
        appliesTo: ALL,
        scope: 'person',
        deadline: 'internal',
        owner: 'coordinator',
      }),
      step('pre.visa', {
        anchor: 'arrival',
        offset: { value: -14, unit: 'day' },
        appliesTo: ALL,
        scope: 'person',
        deadline: 'internal',
        owner: 'assignee',
        requiresEvidence: true,
        dependsOn: ['pre.coe'],
      }),
      step('arr.moving_in', {
        anchor: 'arrival',
        offset: { value: 14, unit: 'day' },
        appliesTo: ALL,
        scope: 'household',
        deadline: 'statutory',
        owner: 'assignee',
        legalBasis: '測試用法源 第一條',
        texts: texts('轉入申報', 'Moving-in notification', '転入届'),
      }),
      step('arr.spouse_insurance', {
        anchor: 'arrival',
        offset: { value: 14, unit: 'day' },
        appliesTo: ['spouse'],
        scope: 'person',
        deadline: 'internal',
        owner: 'assignee',
        dependsOn: ['arr.moving_in'],
      }),
      step('arr.self_bank', {
        anchor: 'arrival',
        offset: { value: 30, unit: 'day' },
        appliesTo: ['self'],
        scope: 'person',
        deadline: 'internal',
        owner: 'assignee',
      }),
      step('arr.spouse_after_bank', {
        anchor: 'arrival',
        offset: { value: 30, unit: 'day' },
        appliesTo: ['spouse'],
        scope: 'person',
        deadline: 'internal',
        owner: 'assignee',
        dependsOn: ['arr.self_bank'],
      }),
      step('arr.school', {
        anchor: 'arrival',
        offset: { value: 30, unit: 'day' },
        appliesTo: ['child'],
        scope: 'person',
        deadline: 'internal',
        owner: 'assignee',
      }),
      step('addr.notice', {
        anchor: 'address_change',
        offset: { value: 14, unit: 'day' },
        appliesTo: ALL,
        scope: 'household',
        deadline: 'statutory',
        owner: 'assignee',
        legalBasis: '測試用法源 第二條',
        texts: texts('住所變更申報', 'Change of address notification', '住所変更届'),
      }),
      step('addr.card_update', {
        anchor: 'address_change',
        offset: { value: 14, unit: 'day' },
        appliesTo: ALL,
        scope: 'person',
        deadline: 'statutory',
        owner: 'assignee',
        legalBasis: '測試用法源 第三條',
        dependsOn: ['addr.notice'],
      }),
    ],
  };
}

export function inPlaybook(effectiveFrom = '2027-01-01'): PlaybookFile {
  return {
    origin: 'TW',
    host: 'IN',
    effectiveFrom,
    steps: [
      step('in.form_c', {
        anchor: 'arrival',
        offset: { value: 24, unit: 'hour' },
        appliesTo: ALL,
        scope: 'household',
        deadline: 'statutory',
        owner: 'external',
        legalBasis: '測試用法源 Form C',
      }),
      step('in.frro', {
        anchor: 'arrival',
        offset: { value: 14, unit: 'day' },
        appliesTo: ['self', 'spouse'],
        scope: 'person',
        deadline: 'statutory',
        owner: 'assignee',
        legalBasis: '測試用法源 FRRO',
        requiresEvidence: true,
      }),
      step('in.addr.form_c', {
        anchor: 'address_change',
        offset: { value: 24, unit: 'hour' },
        appliesTo: ALL,
        scope: 'household',
        deadline: 'statutory',
        owner: 'external',
        legalBasis: '測試用法源 Form C',
      }),
    ],
  };
}

/** 匯入手冊並回傳版本 id。匯入失敗時直接拋出，測試不需處理。 */
export async function seedPlaybook(prisma: PrismaClient, file: PlaybookFile): Promise<string> {
  const result = await importPlaybook(prisma, file);
  if (!result.ok) throw new Error(`測試手冊匯入失敗：${JSON.stringify(result)}`);
  return result.versionId;
}

export const MOBILITY_TEST_PASSWORD = 'Passw0rd';

/** 建立可登入的使用者，回傳使用者與登入後的 Cookie 標頭。 */
export async function loginUser(
  app: Express,
  prisma: PrismaClient,
  overrides: Parameters<typeof createUser>[1] = {},
) {
  const user = await createUser(prisma, overrides);
  await prisma.user.update({
    where: { id: user.id },
    data: { passwordHash: await hashPassword(MOBILITY_TEST_PASSWORD) },
  });
  const res = await request(app)
    .post('/api/auth/login')
    .send({ email: user.email, password: MOBILITY_TEST_PASSWORD });
  return { user, cookie: cookieHeader(res.headers) };
}

/** 授予某使用者若干派駐國的承辦權限。 */
export async function grantCoordinator(prisma: PrismaClient, userId: string, countries: string[]) {
  await prisma.mobilityCoordinatorCountry.createMany({
    data: countries.map((countryCode) => ({ userId, countryCode })),
  });
}
