import { ErrorCode, Role, UserStatus } from '@ams/shared';
import type { PrismaClient } from '@prisma/client';
import { AppError } from '../../lib/app-error';
import type { PrismaTransaction } from '../../lib/prisma';
import type { Actor } from '../users/visibility.service';

type Db = PrismaClient | PrismaTransaction;

/**
 * 調班權限。
 *
 * 調班權限不是角色，而是管理者對個別使用者授予的「可調整哪些部門直屬成員」的範圍：
 *   - 管理者可調整所有在職使用者，不需授權
 *   - 被授權者只能調整授權部門的直屬成員，不遞迴至下層部門
 *   - 擔任部門主管不會自動取得權限
 *   - 被授權者不可調整自己的班別（比照不可簽核自己的單據）
 *
 * 本模組是這些規則的唯一實作；查詢班表的可視範圍另經 visibility.service 的
 * canViewShiftsOf，它在既有的管理鏈規則之外再加上這裡的判定。
 */

export type ShiftPermission = 'ok' | 'self' | 'forbidden';

export interface ShiftTarget {
  id: string;
  status: string;
  departmentId: string | null;
}

/** 純函式：給定 actor 的有效授權部門，判定能否調整某位使用者的班別。 */
export function shiftPermissionFor(
  actor: Actor,
  editableDepartmentIds: ReadonlySet<string>,
  target: ShiftTarget,
): ShiftPermission {
  if (target.status !== UserStatus.ACTIVE) return 'forbidden';
  if (actor.role === Role.ADMIN) return 'ok';
  // 只有真的握有授權者才回報「不可調整自己」；沒有任何授權者一律是權限不足
  if (target.id === actor.userId) return editableDepartmentIds.size > 0 ? 'self' : 'forbidden';
  if (target.departmentId && editableDepartmentIds.has(target.departmentId)) return 'ok';
  return 'forbidden';
}

/**
 * actor 目前有效的授權部門。
 *
 * 只計入「部門仍啟用」且「actor 本人在職」的授權列：停用部門或停用被授權者時
 * 授權隨之失效，但授權列本身保留，重新啟用即恢復，不需要管理者重新設定。
 */
export async function getEditableDepartmentIds(db: Db, actorId: string): Promise<Set<string>> {
  const rows = await db.shiftEditorDepartment.findMany({
    where: {
      userId: actorId,
      user: { status: UserStatus.ACTIVE },
      department: { isActive: true },
    },
    select: { departmentId: true },
  });
  return new Set(rows.map((r) => r.departmentId));
}

/** 是否可調整任何人的班別。只影響前端是否顯示排班表入口。 */
export async function canAssignAnyShift(db: Db, actor: Actor): Promise<boolean> {
  if (actor.role === Role.ADMIN) return true;
  return (await getEditableDepartmentIds(db, actor.userId)).size > 0;
}

/** 能否調整單一使用者的班別。查無此人視為不可。 */
export async function canAssignShiftOf(db: Db, actor: Actor, targetUserId: string) {
  const [target, editable] = await Promise.all([
    db.user.findUnique({
      where: { id: targetUserId },
      select: { id: true, status: true, departmentId: true },
    }),
    actor.role === Role.ADMIN
      ? Promise.resolve(new Set<string>())
      : getEditableDepartmentIds(db, actor.userId),
  ]);
  if (!target) return false;
  return shiftPermissionFor(actor, editable, target) === 'ok';
}

/**
 * 批次調班前的權限檢查：所有目標都可調整才通過。
 *
 * 一次撈齊所有目標，查詢數不隨人數增加。本人優先回報為「不可調整自己」，
 * 讓前端顯示比「權限不足」更明確的訊息。回傳目標的姓名，供後續錯誤參數使用。
 */
export async function assertCanAssignShifts(
  db: Db,
  actor: Actor,
  targetUserIds: string[],
): Promise<Map<string, { name: string; departmentId: string | null }>> {
  const ids = [...new Set(targetUserIds)];
  const [targets, editable] = await Promise.all([
    db.user.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true, status: true, departmentId: true },
    }),
    actor.role === Role.ADMIN
      ? Promise.resolve(new Set<string>())
      : getEditableDepartmentIds(db, actor.userId),
  ]);

  if (targets.length !== ids.length) {
    throw new AppError(ErrorCode.NOT_FOUND, { params: { resource: 'user' } });
  }

  for (const target of targets) {
    const permission = shiftPermissionFor(actor, editable, target);
    if (permission === 'self') throw new AppError(ErrorCode.SHIFT_ASSIGN_SELF);
    if (permission === 'forbidden') {
      throw new AppError(ErrorCode.FORBIDDEN, { params: { userId: target.id } });
    }
  }

  return new Map(targets.map((t) => [t.id, { name: t.name, departmentId: t.departmentId }]));
}

/** 能否檢視（並調整）某部門的排班表。管理者可檢視任何部門。 */
export async function assertCanViewRoster(
  db: Db,
  actor: Actor,
  departmentId: string,
): Promise<void> {
  if (actor.role === Role.ADMIN) return;
  const editable = await getEditableDepartmentIds(db, actor.userId);
  if (!editable.has(departmentId)) throw new AppError(ErrorCode.FORBIDDEN);
}
