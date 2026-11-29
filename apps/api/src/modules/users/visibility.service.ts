import { ErrorCode, Role } from '@ams/shared';
import type { PrismaClient } from '@prisma/client';
import { AppError } from '../../lib/app-error';
// shift/permission 只以型別引用本模組的 Actor，執行期沒有循環相依
import { canAssignShiftOf } from '../shift/permission';

/**
 * 資料可視範圍。
 *
 * 系統只有 admin 與 employee 兩種角色，「主管」不是角色而是由 managerId 關係
 * 推導出的身分。可視範圍因此有三條規則：
 *   - 管理者可存取所有人
 *   - 任何人可存取自己
 *   - 位於某人管理鏈上層者，可存取該人（含遞迴的下層，不限直屬一層）
 *
 * 這個模組是這三條規則的唯一實作，所有領域模組都必須經由它判斷，
 * 避免同一規則在各處被重寫而產生分歧。
 */

export interface Actor {
  userId: string;
  role: Role;
}

/** 管理鏈的最大追溯深度。資料若因缺陷而成環，此上限可避免無限迴圈。 */
const MAX_CHAIN_DEPTH = 32;

/**
 * 判斷 actor 是否位於 targetUserId 的管理鏈上層。
 *
 * 由目標往上走而非由 actor 往下展開：管理鏈深度遠小於下屬人數，
 * 這個方向的查詢量小得多。
 */
export async function isInManagementChain(
  prisma: PrismaClient,
  actorUserId: string,
  targetUserId: string,
): Promise<boolean> {
  let currentId: string | null = targetUserId;

  for (let depth = 0; depth < MAX_CHAIN_DEPTH; depth++) {
    const current: { managerId: string | null } | null = await prisma.user.findUnique({
      where: { id: currentId },
      select: { managerId: true },
    });
    if (!current?.managerId) return false;
    if (current.managerId === actorUserId) return true;
    currentId = current.managerId;
  }

  return false;
}

/** 判斷 actor 是否可存取指定使用者的資料。 */
export async function canAccessUser(
  prisma: PrismaClient,
  actor: Actor,
  targetUserId: string,
): Promise<boolean> {
  if (actor.role === Role.ADMIN) return true;
  if (actor.userId === targetUserId) return true;
  return isInManagementChain(prisma, actor.userId, targetUserId);
}

/**
 * 判斷 actor 是否可檢視指定使用者的班表。
 *
 * 在既有的可視範圍之外，擁有目標所屬部門調班權限者也可檢視其班別。
 * 這個放寬只適用於班表查詢：出勤、假單與加班的存取點仍只用 canAccessUser，
 * 調班權限不因此擴及那些資料。
 */
export async function canViewShiftsOf(
  prisma: PrismaClient,
  actor: Actor,
  targetUserId: string,
): Promise<boolean> {
  if (await canAccessUser(prisma, actor, targetUserId)) return true;
  return canAssignShiftOf(prisma, actor, targetUserId);
}

/** 可存取時通過，否則拋出權限不足。 */
export async function assertCanAccessUser(
  prisma: PrismaClient,
  actor: Actor,
  targetUserId: string,
): Promise<void> {
  if (!(await canAccessUser(prisma, actor, targetUserId))) {
    throw new AppError(ErrorCode.FORBIDDEN);
  }
}

/**
 * 取得某使用者管理鏈下層的所有使用者識別碼（遞迴，不含自己）。
 *
 * 以遞迴 CTE 一次查完，避免逐層查詢造成 N+1。
 */
export async function getSubordinateIds(
  prisma: PrismaClient,
  managerId: string,
): Promise<string[]> {
  const rows: { id: string }[] = await prisma.$queryRaw`
    WITH RECURSIVE subordinates AS (
      SELECT id FROM users WHERE manager_id = ${managerId}::uuid
      UNION
      SELECT u.id FROM users u
      INNER JOIN subordinates s ON u.manager_id = s.id
    )
    SELECT id FROM subordinates
  `;
  return rows.map((r) => r.id);
}

/**
 * 取得 actor 可存取的使用者識別碼清單。
 *
 * 管理者回傳 null 表示「不設限」，讓呼叫端省下一次全表查詢：
 * 查詢條件直接略過使用者篩選即可。
 */
export async function getVisibleUserIds(
  prisma: PrismaClient,
  actor: Actor,
): Promise<string[] | null> {
  if (actor.role === Role.ADMIN) return null;
  const subordinates = await getSubordinateIds(prisma, actor.userId);
  return [actor.userId, ...subordinates];
}

/**
 * 產生可直接用於 Prisma where 條件的使用者篩選。
 *
 * 管理者取得空物件（不設限），其餘取得 { userId: { in: [...] } }。
 */
export async function visibleUserFilter(
  prisma: PrismaClient,
  actor: Actor,
  field = 'userId',
): Promise<Record<string, unknown>> {
  const ids = await getVisibleUserIds(prisma, actor);
  if (ids === null) return {};
  return { [field]: { in: ids } };
}
