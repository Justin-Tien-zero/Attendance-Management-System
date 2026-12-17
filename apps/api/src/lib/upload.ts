import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { ErrorCode } from '@ams/shared';
import type { RequestHandler } from 'express';
import multer from 'multer';
import type { Env } from '../config/env';
import { AppError } from './app-error';

/**
 * 單一檔案上傳的共用設定。
 *
 * 大小與類型限制一律取自環境變數，假單附件與外派證明文件套用同一組限制；
 * 實體檔案以隨機識別碼命名，避免以原始檔名猜測路徑，也避免同名覆蓋。
 * 上傳後一律經過有權限檢查的端點下載，絕不以靜態目錄對外暴露。
 */
export function singleFileUpload(env: Env, destination: string): RequestHandler {
  if (!existsSync(destination)) mkdirSync(destination, { recursive: true });

  const upload = multer({
    storage: multer.diskStorage({
      destination,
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

  return (req, res, next) => {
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
  };
}

/** 取出上傳的檔案；沒有檔案時拋出欄位驗證錯誤。 */
export function requireUploadedFile(file: Express.Multer.File | undefined): Express.Multer.File {
  if (!file) {
    throw new AppError(ErrorCode.VALIDATION_FAILED, {
      fields: [{ field: 'file', code: 'required' }],
    });
  }
  return file;
}

/** multipart 的檔名以 latin1 解碼傳入，中文檔名需還原為 UTF-8。 */
export function uploadedFileName(file: Express.Multer.File): string {
  return Buffer.from(file.originalname, 'latin1').toString('utf8');
}
