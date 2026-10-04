import { ErrorCode, UserStatus, type ApprovalPathDetail, type DepartmentNode } from '@ams/shared';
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
    include: { manager: { select: { id: true, name: true } } },
  });

  const memberCounts = await prisma.user.groupBy({
    by: ['departmentId'],
    where: { status: 'active', departmentId: { not: null } },
    _count: { _all: true },
  });
  const countByDepartment = new Map(
    memberCounts.map((row) => [row.departmentId as string, row._count._all]),
  );

  // 兩個 groupBy 取代逐部門查詢：路徑長度與被引用次數都不隨部門數增加查詢次數
  const pathLengths = await prisma.approvalPathStep.groupBy({
    by: ['departmentId'],
    where: { departmentId: { not: null } },
    _count: { _all: true },
  });
  const pathLengthByDepartment = new Map(
    pathLengths.map((row) => [row.departmentId as string, row._count._all]),
  );

  const references = await prisma.approvalPathStep.groupBy({
    by: ['approverDepartmentId'],
    _count: { _all: true },
  });
  const referenceCountByDepartment = new Map(
    references.map((row) => [row.approverDepartmentId, row._count._all]),
  );

  const nodes = new Map<string, DepartmentNode>();
  for (const dept of departments) {
    nodes.set(dept.id, {
      id: dept.id,
      name: dept.name,
      parentId: dept.parentId,
      isActive: dept.isActive,
      memberCount: countByDepartment.get(dept.id) ?? 0,
      managerId: dept.managerId,
      managerName: dept.manager?.name ?? null,
      approvalPathLength: pathLengthByDepartment.get(dept.id) ?? 0,
      referencedByPathCount: referenceCountByDepartment.get(dept.id) ?? 0,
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

/**
 * 確認可指定為部門主管。
 *
 * 只要求在職，不要求隸屬於該部門——跨部門兼管在實務上存在。
 */
export async function assertManagerAssignable(
  prisma: PrismaClient,
  managerId: string,
): Promise<void> {
  const user = await prisma.user.findUnique({
    where: { id: managerId },
    select: { id: true, status: true },
  });
  if (!user) throw new AppError(ErrorCode.NOT_FOUND, { params: { field: 'managerId' } });
  if (user.status !== UserStatus.ACTIVE) {
    throw new AppError(ErrorCode.DEPARTMENT_MANAGER_INACTIVE);
  }
}

/** 簽核路徑的擁有者：部門或員工，恰有一個。 */
export type PathOwner = { departmentId: string } | { userId: string };

/**
 * 設定簽核路徑。整條取代而非增修，空陣列即清除。
 *
 * 以交易包住「刪除舊的、寫入新的」：中途失敗會讓路徑停在半套狀態，
 * 而半套的路徑會讓此後所有送單的簽核人都是錯的。
 */
export async function setApprovalPath(
  prisma: PrismaClient,
  owner: PathOwner,
  departmentIds: string[],
): Promise<void> {
  if (new Set(departmentIds).size !== departmentIds.length) {
    throw new AppError(ErrorCode.APPROVAL_PATH_DUPLICATE_DEPARTMENT);
  }

  if (departmentIds.length > 0) {
    const found = await prisma.department.count({ where: { id: { in: departmentIds } } });
    if (found !== departmentIds.length) {
      throw new AppError(ErrorCode.NOT_FOUND, { params: { field: 'departmentIds' } });
    }
  }

  await prisma.$transaction(async (tx) => {
    await tx.approvalPathStep.deleteMany({ where: owner });
    if (departmentIds.length > 0) {
      await tx.approvalPathStep.createMany({
        data: departmentIds.map((id, i) => ({
          ...owner,
          stepOrder: i + 1,
          approverDepartmentId: id,
        })),
      });
    }
  });
}

/** 讀取簽核路徑，附上各關部門與其當時主管，供介面顯示。 */
export async function getApprovalPath(
  prisma: PrismaClient,
  owner: PathOwner,
): Promise<ApprovalPathDetail> {
  const steps = await prisma.approvalPathStep.findMany({
    where: owner,
    orderBy: { stepOrder: 'asc' },
    include: {
      approverDepartment: {
        select: {
          id: true,
          name: true,
          manager: { select: { id: true, name: true, status: true } },
        },
      },
    },
  });

  return {
    steps: steps.map((s) => {
      // 主管已停用時視為不可用：該關展開時會被跳過，介面也該看得出來
      const manager = s.approverDepartment.manager;
      const usable = manager && manager.status === UserStatus.ACTIVE ? manager : null;
      return {
        stepOrder: s.stepOrder,
        approverDepartmentId: s.approverDepartment.id,
        approverDepartmentName: s.approverDepartment.name,
        approverId: usable?.id ?? null,
        approverName: usable?.name ?? null,
      };
    }),
  };
}
