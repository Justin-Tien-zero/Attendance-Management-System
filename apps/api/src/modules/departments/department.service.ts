import { ErrorCode, type DepartmentNode } from '@ams/shared';
import type { PrismaClient } from '@prisma/client';
import { AppError } from '../../lib/app-error';

/** 部門階層的最大追溯深度，避免資料異常造成無限迴圈。 */
const MAX_DEPTH = 32;

/**
 * 檢查將 departmentId 的上層設為 parentId 是否會形成環路。
 *
 * 由候選的上層往根部走：若途中遇到 departmentId 本身，代表 parentId 其實是
 * departmentId 的下層，接上去就會成環。
 */
export async function assertNoDepartmentCycle(
  prisma: PrismaClient,
  departmentId: string,
  parentId: string | null,
): Promise<void> {
  if (!parentId) return;
  if (parentId === departmentId) {
    throw new AppError(ErrorCode.DEPARTMENT_CYCLE);
  }

  let currentId: string | null = parentId;
  for (let depth = 0; depth < MAX_DEPTH; depth++) {
    const current: { parentId: string | null } | null = await prisma.department.findUnique({
      where: { id: currentId },
      select: { parentId: true },
    });
    if (!current) return;
    if (current.parentId === departmentId) {
      throw new AppError(ErrorCode.DEPARTMENT_CYCLE);
    }
    if (!current.parentId) return;
    currentId = current.parentId;
  }

  // 追溯超過上限代表既有資料已成環，拒絕再加深
  throw new AppError(ErrorCode.DEPARTMENT_CYCLE);
}

/**
 * 檢查部門是否可被刪除。
 *
 * 仍有在職成員或子部門時不可刪除，只能停用：刪除會使歷史資料失去歸屬。
 */
export async function assertDeletable(prisma: PrismaClient, departmentId: string): Promise<void> {
  const [memberCount, childCount] = await Promise.all([
    prisma.user.count({ where: { departmentId, status: 'active' } }),
    prisma.department.count({ where: { parentId: departmentId } }),
  ]);

  if (memberCount > 0) {
    throw new AppError(ErrorCode.DEPARTMENT_HAS_MEMBERS, { params: { memberCount } });
  }
  if (childCount > 0) {
    throw new AppError(ErrorCode.DEPARTMENT_HAS_CHILDREN, { params: { childCount } });
  }
}

/** 取得部門樹。一次撈出全部後在記憶體組裝，避免逐層查詢。 */
export async function getDepartmentTree(
  prisma: PrismaClient,
  options: { includeInactive?: boolean } = {},
): Promise<DepartmentNode[]> {
  const departments = await prisma.department.findMany({
    where: options.includeInactive ? {} : { isActive: true },
    orderBy: { name: 'asc' },
  });

  const memberCounts = await prisma.user.groupBy({
    by: ['departmentId'],
    where: { status: 'active', departmentId: { not: null } },
    _count: { _all: true },
  });
  const countByDepartment = new Map(
    memberCounts.map((row) => [row.departmentId as string, row._count._all]),
  );

  const nodes = new Map<string, DepartmentNode>();
  for (const dept of departments) {
    nodes.set(dept.id, {
      id: dept.id,
      name: dept.name,
      parentId: dept.parentId,
      isActive: dept.isActive,
      memberCount: countByDepartment.get(dept.id) ?? 0,
      children: [],
    });
  }

  const roots: DepartmentNode[] = [];
  for (const node of nodes.values()) {
    const parent = node.parentId ? nodes.get(node.parentId) : undefined;
    if (parent) parent.children.push(node);
    else roots.push(node);
  }

  return roots;
}
