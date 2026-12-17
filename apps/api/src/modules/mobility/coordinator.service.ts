import {
  AuditAction,
  ErrorCode,
  UserStatus,
  type MobilityCoordinatorGrant,
  type MobilityCountry,
} from '@ams/shared';
import type { PrismaClient } from '@prisma/client';
import { AppError } from '../../lib/app-error';
import type { Actor } from '../users/visibility.service';

/**
 * 外派承辦權限的授予與收回（僅管理者）。
 *
 * 授權列本身只記得「誰、哪一國、誰授予、何時」；收回會刪除授權列，
 * 因此授予與收回都另寫稽核紀錄，事後才查得到某人曾經擁有過哪國的權限。
 */

export async function listCoordinatorGrants(
  prisma: PrismaClient,
): Promise<MobilityCoordinatorGrant[]> {
  const rows = await prisma.mobilityCoordinatorCountry.findMany({
    include: {
      user: { select: { name: true, email: true } },
      grantedBy: { select: { id: true, name: true } },
    },
    orderBy: [{ countryCode: 'asc' }, { createdAt: 'asc' }],
  });
  return rows.map((r) => ({
    userId: r.userId,
    name: r.user.name,
    email: r.user.email,
    country: r.countryCode as MobilityCountry,
    grantedBy: r.grantedBy,
    createdAt: r.createdAt.toISOString(),
  }));
}

/** 授予。重複授予視為成功且不改變原授予紀錄（冪等）。 */
export async function grantCoordinator(
  prisma: PrismaClient,
  actor: Actor,
  userId: string,
  country: MobilityCountry,
): Promise<void> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { status: true } });
  if (!user) throw new AppError(ErrorCode.NOT_FOUND, { params: { resource: 'user' } });
  if (user.status !== UserStatus.ACTIVE) throw new AppError(ErrorCode.MOBILITY_USER_INACTIVE);

  await prisma.$transaction(async (tx) => {
    const existing = await tx.mobilityCoordinatorCountry.findUnique({
      where: { userId_countryCode: { userId, countryCode: country } },
    });
    if (existing) return;
    await tx.mobilityCoordinatorCountry.create({
      data: { userId, countryCode: country, grantedById: actor.userId },
    });
    await tx.auditLog.create({
      data: {
        actorId: actor.userId,
        action: AuditAction.MOBILITY_COORDINATOR_GRANTED,
        entityType: 'user',
        entityId: userId,
        after: { country },
      },
    });
  });
}

/** 收回。不存在的授權視為成功（冪等）。 */
export async function revokeCoordinator(
  prisma: PrismaClient,
  actor: Actor,
  userId: string,
  country: MobilityCountry,
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.mobilityCoordinatorCountry.deleteMany({
      where: { userId, countryCode: country },
    });
    if (count === 0) return;
    await tx.auditLog.create({
      data: {
        actorId: actor.userId,
        action: AuditAction.MOBILITY_COORDINATOR_REVOKED,
        entityType: 'user',
        entityId: userId,
        before: { country },
      },
    });
  });
}
