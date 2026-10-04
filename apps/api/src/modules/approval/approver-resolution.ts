import { ApprovalPathSource, ErrorCode, Role, UserStatus } from '@ams/shared';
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

/** 解析簽核路徑所需的部門資訊。 */
export interface PathDepartment {
  id: string;
  parentId: string | null;
  managerId: string | null;
}

/** 組織階層往上補足時的最大深度，與管理鏈同一個量級。 */
const MAX_TREE_DEPTH = 32;

/**
 * 依簽核路徑推導簽核人（純函式）。
 *
 * 路徑的每一關指定一個部門，簽核人即該部門當時的主管。下列情況跳過該關並往下取：
 *   - 部門未設定主管
 *   - 主管已停用
 *   - 主管即為申請人本人
 *   - 主管已出現在本單的其他關卡
 *
 * 路徑長度不足所需關卡數時，自路徑最後一關的部門沿組織階層往上，依序取各上層部門的主管。
 * 仍不足時回傳既有結果，由呼叫端以最上層管理者補足——與管理鏈版本的分工一致。
 */
export function resolveApproverPathChain(
  requesterId: string,
  requiredSteps: number,
  path: string[],
  department: (id: string) => PathDepartment | undefined,
  lookup: (id: string) => ChainUser | undefined,
): string[] {
  const approvers: string[] = [];
  const seen = new Set<string>([requesterId]);

  const take = (deptId: string | null | undefined): void => {
    if (!deptId || approvers.length >= requiredSteps) return;
    const dept = department(deptId);
    if (!dept?.managerId) return;
    const manager = lookup(dept.managerId);
    if (!manager || manager.status !== UserStatus.ACTIVE) return;
    if (seen.has(manager.id)) return;
    approvers.push(manager.id);
    seen.add(manager.id);
  };

  for (const deptId of path) {
    if (approvers.length >= requiredSteps) break;
    take(deptId);
  }

  // 關卡數不足：自路徑最後一關的部門往上走組織階層
  if (approvers.length < requiredSteps && path.length > 0) {
    let currentId = department(path[path.length - 1]!)?.parentId ?? null;
    for (
      let depth = 0;
      depth < MAX_TREE_DEPTH && currentId && approvers.length < requiredSteps;
      depth++
    ) {
      const dept = department(currentId);
      if (!dept) break;
      take(dept.id);
      currentId = dept.parentId;
    }
  }

  return approvers;
}

export interface ResolvedApprovers {
  approverIds: string[];
  /** 本次採用的來源。記在單據上，否則日後無從判斷一張單為何走了那條路 */
  source: ApprovalPathSource;
}

/**
 * 載入資料並推導簽核人。找不到任何簽核人時拋出。
 *
 * 解析順序：員工的客製化路徑 → 所屬部門的路徑 → 回退為管理鏈。
 * 查詢次數固定，與路徑長度和組織深度無關。
 */
export async function resolveApprovers(
  db: Db,
  input: { requesterId: string; departmentId: string | null; requiredSteps: number },
): Promise<ResolvedApprovers> {
  const { requesterId, departmentId, requiredSteps } = input;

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
  const adminIds = admins.map((a) => a.id);

  // 客製化路徑優先於部門路徑；客製化存在時完全不讀部門路徑
  const userPath = await db.approvalPathStep.findMany({
    where: { userId: requesterId },
    orderBy: { stepOrder: 'asc' },
    select: { approverDepartmentId: true },
  });
  const departmentPath =
    userPath.length > 0 || !departmentId
      ? []
      : await db.approvalPathStep.findMany({
          where: { departmentId },
          orderBy: { stepOrder: 'asc' },
          select: { approverDepartmentId: true },
        });

  const path = userPath.length > 0 ? userPath : departmentPath;

  let approvers: string[];
  let source: ApprovalPathSource;

  if (path.length > 0) {
    // 部門表很小（組織單位數量級），整表載入即可涵蓋路徑與往上補足所需
    const departments = await db.department.findMany({
      select: { id: true, parentId: true, managerId: true },
    });
    const deptById = new Map(departments.map((d) => [d.id, d]));

    approvers = resolveApproverPathChain(
      requesterId,
      requiredSteps,
      path.map((s) => s.approverDepartmentId),
      (id) => deptById.get(id),
      (id) => byId.get(id),
    );

    // 走完路徑與組織階層仍不足時，以最上層管理者補足——
    // 與管理鏈版本相同的收尾，差別只在前半段的來源
    const seen = new Set<string>([requesterId, ...approvers]);
    for (const adminId of adminIds) {
      if (approvers.length >= requiredSteps) break;
      if (!seen.has(adminId)) {
        approvers.push(adminId);
        seen.add(adminId);
      }
    }
    source =
      userPath.length > 0 ? ApprovalPathSource.USER_PATH : ApprovalPathSource.DEPARTMENT_PATH;
  } else {
    approvers = resolveApproverChain(requesterId, requiredSteps, (id) => byId.get(id), adminIds);
    source = ApprovalPathSource.MANAGER_CHAIN;
  }

  if (approvers.length === 0) {
    throw new AppError(ErrorCode.NO_APPROVER_AVAILABLE);
  }
  return { approverIds: approvers, source };
}
