import { existsSync } from 'node:fs';
import { unlink } from 'node:fs/promises';
import { join } from 'node:path';
import {
  addMobilityMemberSchema,
  createMobilityCaseSchema,
  createMobilityEventSchema,
  ErrorCode,
  mobilityCaseListQuerySchema,
  mobilityCoordinatorParamsSchema,
  mobilityTaskActionSchema,
  Role,
  updateMobilityCaseSchema,
  updateMobilityEventSchema,
  type AddMobilityMemberInput,
  type CreateMobilityCaseInput,
  type CreateMobilityEventInput,
  type MobilityCaseListQuery,
  type MobilityCoordinatorParams,
  type MobilityTaskActionInput,
  type UpdateMobilityCaseInput,
  type UpdateMobilityEventInput,
} from '@ams/shared';
import type { PrismaClient } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import type { Env } from '../../config/env';
import { authenticate, requirePasswordChanged, requireRole } from '../../middleware/auth';
import { asyncHandler } from '../../middleware/error';
import { AppError } from '../../lib/app-error';
import { requireUploadedFile, singleFileUpload, uploadedFileName } from '../../lib/upload';
import { body, params, query, validate } from '../../middleware/validate';
import type { MailPort } from '../mail/mail-port';
import { addMember, createCase, createEvent, updateCase, updateEvent } from './case.service';
import { grantCoordinator, listCoordinatorGrants, revokeCoordinator } from './coordinator.service';
import { assertIsCoordinator } from './permission';
import { runMobilityNotify } from './notify.job';
import { getPlaybookVersion, listPlaybooks } from './playbook.service';
import { getCaseDetail, getMyCase, listAssignableUsers, listCases } from './query.service';
import { applyTaskAction, assertCanUploadEvidence, getEvidenceForDownload } from './task.service';

export interface MobilityRouterDeps {
  prisma: PrismaClient;
  env: Env;
  mailer: MailPort;
}

const idParams = z.object({ id: z.string().uuid() });
const versionParams = z.object({ id: z.string().uuid(), versionId: z.string().uuid() });
const eventParams = z.object({ id: z.string().uuid(), eventId: z.string().uuid() });

/**
 * 外派（Global Mobility）API。
 *
 * 權限一律由 ./permission 判定，與管理鏈的可視範圍無關。
 */
export function createMobilityRouter(deps: MobilityRouterDeps): Router {
  const { prisma, env, mailer } = deps;
  const router = Router();

  // 證明文件與假單附件分開存放，日後的保存期限與刪除只需掃描這一區
  const evidenceDir = join(env.UPLOAD_DIR, 'mobility');
  const upload = singleFileUpload(env, evidenceDir);

  router.use(authenticate(env), requirePasswordChanged);

  // --- 手冊（唯讀） -------------------------------------------------------

  router.get(
    '/playbooks',
    asyncHandler(async (req, res) => {
      await assertIsCoordinator(prisma, req.auth!);
      res.json({ items: await listPlaybooks(prisma) });
    }),
  );

  router.get(
    '/playbooks/:id/versions/:versionId',
    validate({ params: versionParams }),
    asyncHandler(async (req, res) => {
      await assertIsCoordinator(prisma, req.auth!);
      const { id, versionId } = params<{ id: string; versionId: string }>(req);
      res.json({ version: await getPlaybookVersion(prisma, id, versionId) });
    }),
  );

  // --- 案件 ---------------------------------------------------------------

  router.get(
    '/cases',
    validate({ query: mobilityCaseListQuerySchema }),
    asyncHandler(async (req, res) => {
      res.json({ items: await listCases(prisma, req.auth!, query<MobilityCaseListQuery>(req)) });
    }),
  );

  router.post(
    '/cases',
    validate({ body: createMobilityCaseSchema }),
    asyncHandler(async (req, res) => {
      const created = await createCase(prisma, req.auth!, body<CreateMobilityCaseInput>(req));
      res.status(201).json({ case: await getCaseDetail(prisma, req.auth!, created.id) });
    }),
  );

  /** 建立案件時可選的外派者（管理者與承辦人）。 */
  router.get(
    '/assignable-users',
    asyncHandler(async (req, res) => {
      res.json({ items: await listAssignableUsers(prisma, req.auth!) });
    }),
  );

  /** 外派者本人的案件。沒有案件時 case 為 null。 */
  router.get(
    '/my-case',
    asyncHandler(async (req, res) => {
      res.json({ case: await getMyCase(prisma, req.auth!) });
    }),
  );

  router.get(
    '/cases/:id',
    validate({ params: idParams }),
    asyncHandler(async (req, res) => {
      const { id } = params<{ id: string }>(req);
      res.json({ case: await getCaseDetail(prisma, req.auth!, id) });
    }),
  );

  router.patch(
    '/cases/:id',
    validate({ params: idParams, body: updateMobilityCaseSchema }),
    asyncHandler(async (req, res) => {
      const { id } = params<{ id: string }>(req);
      await updateCase(prisma, req.auth!, id, body<UpdateMobilityCaseInput>(req));
      res.json({ case: await getCaseDetail(prisma, req.auth!, id) });
    }),
  );

  router.post(
    '/cases/:id/members',
    validate({ params: idParams, body: addMobilityMemberSchema }),
    asyncHandler(async (req, res) => {
      const { id } = params<{ id: string }>(req);
      const member = await addMember(prisma, req.auth!, id, body<AddMobilityMemberInput>(req));
      res.status(201).json({ member });
    }),
  );

  router.post(
    '/cases/:id/events',
    validate({ params: idParams, body: createMobilityEventSchema }),
    asyncHandler(async (req, res) => {
      const { id } = params<{ id: string }>(req);
      const event = await createEvent(prisma, req.auth!, id, body<CreateMobilityEventInput>(req));
      res.status(201).json({ event });
    }),
  );

  router.patch(
    '/cases/:id/events/:eventId',
    validate({ params: eventParams, body: updateMobilityEventSchema }),
    asyncHandler(async (req, res) => {
      const { id, eventId } = params<{ id: string; eventId: string }>(req);
      await updateEvent(prisma, req.auth!, id, eventId, body<UpdateMobilityEventInput>(req));
      res.status(204).end();
    }),
  );

  // --- 待辦與證明文件 -----------------------------------------------------

  router.post(
    '/tasks/:id/actions',
    validate({ params: idParams, body: mobilityTaskActionSchema }),
    asyncHandler(async (req, res) => {
      const { id } = params<{ id: string }>(req);
      await applyTaskAction(prisma, req.auth!, id, body<MobilityTaskActionInput>(req));
      res.status(204).end();
    }),
  );

  router.post(
    '/tasks/:id/evidence',
    validate({ params: idParams }),
    upload,
    asyncHandler(async (req, res) => {
      const { id } = params<{ id: string }>(req);
      const file = requireUploadedFile(req.file);
      try {
        await assertCanUploadEvidence(prisma, req.auth!, id);
      } catch (error) {
        // 檔案在權限檢查前就已落地；不被接受的上傳不能留在磁碟上
        await unlink(file.path).catch(() => {});
        throw error;
      }
      const evidence = await prisma.mobilityEvidence.create({
        data: {
          taskId: id,
          fileName: uploadedFileName(file),
          storedName: file.filename,
          mimeType: file.mimetype,
          sizeBytes: file.size,
          uploadedById: req.auth!.userId,
        },
        select: { id: true, fileName: true, mimeType: true, sizeBytes: true },
      });
      res.status(201).json({ evidence });
    }),
  );

  router.get(
    '/evidence/:id',
    validate({ params: idParams }),
    asyncHandler(async (req, res) => {
      const { id } = params<{ id: string }>(req);
      const evidence = await getEvidenceForDownload(prisma, req.auth!, id);
      const path = join(evidenceDir, evidence.storedName);
      if (!existsSync(path)) throw new AppError(ErrorCode.NOT_FOUND);
      res.setHeader('Content-Type', evidence.mimeType);
      res.setHeader(
        'Content-Disposition',
        `attachment; filename*=UTF-8''${encodeURIComponent(evidence.fileName)}`,
      );
      res.sendFile(path);
    }),
  );

  // --- 承辦權限（管理者） ------------------------------------------------

  router.get(
    '/coordinators',
    requireRole(Role.ADMIN),
    asyncHandler(async (_req, res) => {
      res.json({ items: await listCoordinatorGrants(prisma) });
    }),
  );

  router.put(
    '/coordinators/:userId/:country',
    requireRole(Role.ADMIN),
    validate({ params: mobilityCoordinatorParamsSchema }),
    asyncHandler(async (req, res) => {
      const { userId, country } = params<MobilityCoordinatorParams>(req);
      await grantCoordinator(prisma, req.auth!, userId, country);
      res.status(204).end();
    }),
  );

  router.delete(
    '/coordinators/:userId/:country',
    requireRole(Role.ADMIN),
    validate({ params: mobilityCoordinatorParamsSchema }),
    asyncHandler(async (req, res) => {
      const { userId, country } = params<MobilityCoordinatorParams>(req);
      await revokeCoordinator(prisma, req.auth!, userId, country);
      res.status(204).end();
    }),
  );

  // --- 期限通知（管理者） ------------------------------------------------

  /** 立即執行一次期限通知判定。供驗證與排程停用時使用；已通知者不會重寄。 */
  router.post(
    '/notifications/run',
    requireRole(Role.ADMIN),
    asyncHandler(async (_req, res) => {
      res.json(await runMobilityNotify(prisma, env, mailer));
    }),
  );

  return router;
}
