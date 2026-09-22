import { ErrorCode, Role, UserStatus } from '@ams/shared';
import type { PrismaClient } from '@prisma/client';
import { AppError } from '../../lib/app-error';
import type { PrismaTransaction } from '../../lib/prisma';

type Db = PrismaClient | PrismaTransaction;

/** 簽核人推導所需的使用者資訊。 */
export interface ChainUser {
  id: string;
  managerId: string | null;
  status: string;
  role: string;
}

/** 管理鏈的最大追溯深度。 */
const MAX_CHAIN_DEPTH = 32;

/**
 * 沿管理鏈推導簽核人（純函式）。
 *
 * 規則：
 *   - 由申請人的直屬主管起往上取，跳過已停用者
 *   - 申請人本身若出現在鏈上（例如自己是部門主管），跳過並往上取
 *   - 同一人不得在同一單據上出現於多個關卡
 *   - 管理鏈層級不足時，以最上層的在職管理者補足最後一關
 *   - 完全無法湊出任何簽核人時回傳空陣列，由呼叫端決定拒絕
 */
export function resolveApproverChain(
  requesterId: string,
  requiredSteps: number,
  lookup: (id: string) => ChainUser | undefined,
  fallbackAdminIds: string[],
): string[] {
  const approvers: string[] = [];
  const seen = new Set<string>([requesterId]);

  let currentId: string | null = lookup(requesterId)?.managerId ?? null;
  for (
    let depth = 0;
    depth < MAX_CHAIN_DEPTH && currentId && approvers.length < requiredSteps;
    depth++
  ) {
    const user = lookup(currentId);
    if (!user) break;

    if (user.status === UserStatus.ACTIVE && !seen.has(user.id)) {
      approvers.push(user.id);
      seen.add(user.id);
    }
    currentId = user.managerId;
  }

  // 層級不足：以最上層在職管理者補足，且不得與既有簽核人或申請人重複
  if (approvers.length < requiredSteps) {
    for (const adminId of fallbackAdminIds) {
      if (approvers.length >= requiredSteps) break;
      if (!seen.has(adminId)) {
        approvers.push(adminId);
        seen.add(adminId);
      }
    }
  }

  return approvers;
}

/** 從資料庫載入管理鏈並推導簽核人。找不到任何簽核人時拋出。 */
export async function resolveApprovers(
  db: Db,
  requesterId: string,
  requiredSteps: number,
): Promise<string[]> {
  // 一次載入所有可能用到的使用者：管理鏈深度有限，整表的 id/managerId/status 很小
  const users = await db.user.findMany({
    select: { id: true, managerId: true, status: true, role: true },
  });
  const byId = new Map(users.map((u) => [u.id, u]));

  // 最上層在職管理者：無直屬主管者優先，其次依建立順序
  const admins = await db.user.findMany({
    where: { role: Role.ADMIN, status: UserStatus.ACTIVE },
    orderBy: [{ managerId: { sort: 'asc', nulls: 'first' } }, { createdAt: 'asc' }],
    select: { id: true },
  });

  const approvers = resolveApproverChain(
    requesterId,
    requiredSteps,
    (id) => byId.get(id),
    admins.map((a) => a.id),
  );

  if (approvers.length === 0) {
    throw new AppError(ErrorCode.NO_APPROVER_AVAILABLE);
  }
  return approvers;
}
