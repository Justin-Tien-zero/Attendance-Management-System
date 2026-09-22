import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { ErrorCode, Role } from '@ams/shared';
import type { PrismaClient } from '@prisma/client';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import type { Env } from '../../config/env';
import { AppError } from '../../lib/app-error';
import { authenticate, requireAuth, requirePasswordChanged } from '../../middleware/auth';
import { asyncHandler } from '../../middleware/error';
import { params, validate } from '../../middleware/validate';
import { isInManagementChain } from '../users/visibility.service';

export interface AttachmentRouterDeps {
  prisma: PrismaClient;
  env: Env;
}

/**
 * 假單附件。
 *
 * 實體檔案以隨機識別碼命名存於磁碟區，資料庫只存中繼資料；
 * 下載一律經過權限檢查端點，絕不以靜態目錄對外暴露。
 */
export function createAttachmentRouter({ prisma, env }: AttachmentRouterDeps): Router {
  const router = Router();

  if (!existsSync(env.UPLOAD_DIR)) mkdirSync(env.UPLOAD_DIR, { recursive: true });

  const upload = multer({
    storage: multer.diskStorage({
      destination: env.UPLOAD_DIR,
      // 隨機檔名：避免以原始檔名猜測路徑，也避免同名覆蓋
      filename: (_req, _file, cb) => cb(null, randomUUID()),
    }),
    limits: { fileSize: env.UPLOAD_MAX_BYTES, files: 1 },
    fileFilter: (_req, file, cb) => {
      if (env.UPLOAD_ALLOWED_MIME_TYPES.includes(file.mimetype.toLowerCase())) cb(null, true);
      else
        cb(
          new AppError(ErrorCode.ATTACHMENT_TYPE_NOT_ALLOWED, {
            params: { allowedTypes: env.UPLOAD_ALLOWED_MIME_TYPES },
          }),
        );
    },
  });

  router.use(authenticate(env), requirePasswordChanged);

  router.post(
    '/',
    (req, res, next) => {
      upload.single('file')(req, res, (error: unknown) => {
        if (!error) return next();
        // multer 的大小限制錯誤轉為對應的錯誤代碼
        if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') {
          return next(
            new AppError(ErrorCode.ATTACHMENT_TOO_LARGE, {
              params: { maxBytes: env.UPLOAD_MAX_BYTES },
            }),
          );
        }
        next(error);
      });
    },
    asyncHandler(async (req, res) => {
      const { userId } = requireAuth(req);
      const file = req.file;
      if (!file)
        throw new AppError(ErrorCode.VALIDATION_FAILED, {
          fields: [{ field: 'file', code: 'required' }],
        });

      // multipart 的檔名以 latin1 解碼傳入，中文檔名需還原為 UTF-8
      const fileName = Buffer.from(file.originalname, 'latin1').toString('utf8');

      const attachment = await prisma.attachment.create({
        data: {
          fileName,
          storedName: file.filename,
          mimeType: file.mimetype,
          sizeBytes: file.size,
          uploadedById: userId,
        },
      });
      res.status(201).json({
        attachment: {
          id: attachment.id,
          fileName: attachment.fileName,
          mimeType: attachment.mimeType,
          sizeBytes: attachment.sizeBytes,
        },
      });
    }),
  );

  /** 下載。只有申請人、其管理鏈上層與管理者可下載。 */
  router.get(
    '/:id',
    validate({ params: z.object({ id: z.string().uuid() }) }),
    asyncHandler(async (req, res) => {
      const actor = requireAuth(req);
      const { id } = params<{ id: string }>(req);

      const attachment = await prisma.attachment.findUnique({
        where: { id },
        include: { leaveRequests: { select: { userId: true } } },
      });
      if (!attachment) throw new AppError(ErrorCode.NOT_FOUND);

      // 附件的擁有者：上傳者，以及引用它的假單申請人
      const owners = new Set([
        attachment.uploadedById,
        ...attachment.leaveRequests.map((r) => r.userId),
      ]);
      let allowed = actor.role === Role.ADMIN || owners.has(actor.userId);
      if (!allowed) {
        for (const owner of owners) {
          if (await isInManagementChain(prisma, actor.userId, owner)) {
            allowed = true;
            break;
          }
        }
      }
      if (!allowed) throw new AppError(ErrorCode.FORBIDDEN);

      const path = join(env.UPLOAD_DIR, attachment.storedName);
      if (!existsSync(path)) throw new AppError(ErrorCode.NOT_FOUND);

      res.setHeader('Content-Type', attachment.mimeType);
      res.setHeader(
        'Content-Disposition',
        `attachment; filename*=UTF-8''${encodeURIComponent(attachment.fileName)}`,
      );
      res.sendFile(path);
    }),
  );

  /** 刪除尚未被任何假單引用的附件（上傳後未送單）。 */
  router.delete(
    '/:id',
    validate({ params: z.object({ id: z.string().uuid() }) }),
    asyncHandler(async (req, res) => {
      const actor = requireAuth(req);
      const { id } = params<{ id: string }>(req);
      const attachment = await prisma.attachment.findUnique({
        where: { id },
        include: { leaveRequests: { select: { id: true } } },
      });
      if (!attachment) throw new AppError(ErrorCode.NOT_FOUND);
      if (attachment.uploadedById !== actor.userId && actor.role !== Role.ADMIN)
        throw new AppError(ErrorCode.FORBIDDEN);
      if (attachment.leaveRequests.length > 0) throw new AppError(ErrorCode.FORBIDDEN);

      await prisma.attachment.delete({ where: { id } });
      await unlink(join(env.UPLOAD_DIR, attachment.storedName)).catch(() => undefined);
      res.status(204).end();
    }),
  );

  return router;
}
