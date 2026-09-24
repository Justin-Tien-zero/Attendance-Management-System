import {
  AuditAction,
  updateSystemSettingsSchema,
  type SystemSettingsDetail,
  type UpdateSystemSettingsInput,
} from '@ams/shared';
import type { PrismaClient, SystemSettings } from '@prisma/client';
import { Router } from 'express';
import type { Env } from '../../config/env';
import { getSettings } from '../../lib/settings';
import {
  authenticate,
  requireAuth,
  requirePasswordChanged,
  requireRole,
} from '../../middleware/auth';
import { asyncHandler } from '../../middleware/error';
import { body, validate } from '../../middleware/validate';

export interface SettingsRouterDeps {
  prisma: PrismaClient;
  env: Env;
}

async function toDetail(prisma: PrismaClient, s: SystemSettings): Promise<SystemSettingsDetail> {
  const updater = s.updatedById
    ? await prisma.user.findUnique({ where: { id: s.updatedById }, select: { name: true } })
    : null;
  return {
    annualLeaveExpiryMode: s.annualLeaveExpiryMode as SystemSettingsDetail['annualLeaveExpiryMode'],
    compOffValidMonths: s.compOffValidMonths,
    overtimeDailyLimitMinutes: s.overtimeDailyLimitMinutes,
    overtimeMonthlyLimitMinutes: s.overtimeMonthlyLimitMinutes,
    overtimeMaxFutureDays: s.overtimeMaxFutureDays,
    deputyRequired: s.deputyRequired,
    deputyRequiredThresholdMinutes: s.deputyRequiredThresholdMinutes,
    missingPunchDeadlineDays: s.missingPunchDeadlineDays,
    missingPunchMonthlyLimit: s.missingPunchMonthlyLimit,
    missingPunchTimeSource:
      s.missingPunchTimeSource as SystemSettingsDetail['missingPunchTimeSource'],
    updatedAt: s.updatedAt.toISOString(),
    updatedById: s.updatedById,
    updatedByName: updater?.name ?? null,
  };
}

/** 系統設定：各公司政策不同、由管理者調整的值。修改後立即套用於後續檢核。 */
export function createSettingsRouter({ prisma, env }: SettingsRouterDeps): Router {
  const router = Router();
  router.use(authenticate(env), requirePasswordChanged);

  // 所有已登入者可讀：前端需要門檻值來做送出前的提示
  router.get(
    '/',
    asyncHandler(async (_req, res) => {
      res.json({ settings: await toDetail(prisma, await getSettings(prisma)) });
    }),
  );

  /** 寄信設定檢視。連線資訊由環境變數決定，這裡只回傳非機密欄位供管理者確認。 */
  router.get(
    '/mail',
    requireRole('admin'),
    asyncHandler(async (_req, res) => {
      res.json({
        mail: {
          host: env.SMTP_HOST,
          port: env.SMTP_PORT,
          secure: env.SMTP_SECURE,
          user: env.SMTP_USER || null,
          fromName: env.MAIL_FROM_NAME,
          fromAddress: env.MAIL_FROM_ADDRESS,
          defaultLocale: env.DEFAULT_LOCALE,
        },
      });
    }),
  );

  router.patch(
    '/',
    requireRole('admin'),
    validate({ body: updateSystemSettingsSchema }),
    asyncHandler(async (req, res) => {
      const actor = requireAuth(req);
      const input = body<UpdateSystemSettingsInput>(req);
      const before = await getSettings(prisma);

      const updated = await prisma.$transaction(async (tx) => {
        const s = await tx.systemSettings.update({
          where: { id: 'singleton' },
          data: { ...input, updatedById: actor.userId },
        });
        await tx.auditLog.create({
          data: {
            actorId: actor.userId,
            action: AuditAction.SETTINGS_UPDATED,
            entityType: 'system_settings',
            before: before as object,
            after: input as object,
          },
        });
        return s;
      });
      res.json({ settings: await toDetail(prisma, updated) });
    }),
  );

  return router;
}
