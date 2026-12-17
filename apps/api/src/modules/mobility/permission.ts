import {
  ErrorCode,
  isMobilityCountry,
  MOBILITY_COUNTRIES,
  Role,
  UserStatus,
  type MobilityCountry,
} from '@ams/shared';
import type { PrismaClient } from '@prisma/client';
import { AppError } from '../../lib/app-error';
import type { PrismaTransaction } from '../../lib/prisma';
import type { Actor } from '../users/visibility.service';

type Db = PrismaClient | PrismaTransaction;

/**
 * 外派案件的存取權限。
 *
 * **刻意不經過 users/visibility.service**：那裡的可視範圍以管理鏈推導，
 * 而外派案件（含眷屬資料與證件影本）不得因主管身分而被看見。
 * 主管讀不到案件不是「被排除」，而是從來沒有被納入——這個模組完全不看 managerId。
 *
 *   - 管理者：所有國家的承辦權限
 *   - 被授權者：授權國家的承辦權限，僅在本人在職時有效
 *   - 外派者本人：可檢視自己的案件，執行本人可做的操作
 *   - 任何人（含管理者）不得以承辦身分處理自己為外派者的案件
 */

export type CoordinatePermission = 'ok' | 'self' | 'forbidden';

export interface CaseRef {
  hostCountry: string;
  assigneeId: string;
}

/** actor 目前有效的承辦國家。管理者為所有國家。 */
export async function coordinatorCountries(db: Db, actor: Actor): Promise<Set<MobilityCountry>> {
  if (actor.role === Role.ADMIN) return new Set(MOBILITY_COUNTRIES);
  const rows = await db.mobilityCoordinatorCountry.findMany({
    where: { userId: actor.userId, user: { status: UserStatus.ACTIVE } },
    select: { countryCode: true },
  });
  return new Set(rows.map((r) => r.countryCode).filter(isMobilityCountry));
}

/** 純函式：能否檢視案件。 */
export function canViewCase(
  actor: Actor,
  countries: ReadonlySet<string>,
  mobilityCase: CaseRef,
): boolean {
  return countries.has(mobilityCase.hostCountry) || mobilityCase.assigneeId === actor.userId;
}

/**
 * 純函式：能否以承辦身分處理案件。
 *
 * 本人的案件只有在 actor 原本就握有該國承辦權限時才回報 'self'——
 * 沒有權限的外派者想做承辦人的操作，得到的是一般的權限不足。
 */
export function coordinatePermission(
  actor: Actor,
  countries: ReadonlySet<string>,
  mobilityCase: CaseRef,
): CoordinatePermission {
  if (!countries.has(mobilityCase.hostCountry)) return 'forbidden';
  if (mobilityCase.assigneeId === actor.userId) return 'self';
  return 'ok';
}

export async function assertCanViewCase(db: Db, actor: Actor, mobilityCase: CaseRef) {
  if (!canViewCase(actor, await coordinatorCountries(db, actor), mobilityCase)) {
    throw new AppError(ErrorCode.FORBIDDEN);
  }
}

export function assertCoordinatePermission(permission: CoordinatePermission): void {
  if (permission === 'self') throw new AppError(ErrorCode.MOBILITY_SELF_HANDLING);
  if (permission === 'forbidden') throw new AppError(ErrorCode.FORBIDDEN);
}

export async function assertCanCoordinate(db: Db, actor: Actor, mobilityCase: CaseRef) {
  assertCoordinatePermission(
    coordinatePermission(actor, await coordinatorCountries(db, actor), mobilityCase),
  );
}

/** 能否檢視手冊與外派後台：管理者，或擁有任一國的承辦權限。 */
export async function assertIsCoordinator(db: Db, actor: Actor): Promise<Set<MobilityCountry>> {
  const countries = await coordinatorCountries(db, actor);
  if (countries.size === 0) throw new AppError(ErrorCode.FORBIDDEN);
  return countries;
}
