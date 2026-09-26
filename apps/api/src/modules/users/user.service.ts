import { ErrorCode, Role, UserStatus, type Gender, type UserDetail } from '@ams/shared';
import type { Prisma, PrismaClient, User } from '@prisma/client';
import { AppError } from '../../lib/app-error';
import { businessDateToString } from '../../lib/datetime';

/** 管理鏈的最大追溯深度，避免資料異常造成無限迴圈。 */
const MAX_CHAIN_DEPTH = 32;

/**
 * 檢查將 userId 的直屬主管設為 managerId 是否會形成環路。
 *
 * 由候選主管往上走：若途中遇到 userId 本身，代表候選主管其實在 userId 的
 * 下層，接上去就會成環。
 */
export async function assertNoManagerCycle(
  prisma: PrismaClient,
  userId: string,
  managerId: string | null,
): Promise<void> {
  if (!managerId) return;
  if (managerId === userId) {
    throw new AppError(ErrorCode.MANAGER_CYCLE);
  }

  let currentId: string | null = managerId;
  for (let depth = 0; depth < MAX_CHAIN_DEPTH; depth++) {
    const current: { managerId: string | null } | null = await prisma.user.findUnique({
      where: { id: currentId },
      select: { managerId: true },
    });
    if (!current?.managerId) return;
    if (current.managerId === userId) {
      throw new AppError(ErrorCode.MANAGER_CYCLE);
    }
    currentId = current.managerId;
  }

  throw new AppError(ErrorCode.MANAGER_CYCLE);
}

/**
 * 保證系統至少保留一名在職管理者。
 *
 * 在「把某人降級或停用」之前呼叫：若該人是最後一名在職管理者則拒絕。
 */
export async function assertNotLastAdmin(prisma: PrismaClient, userId: string): Promise<void> {
  const target = await prisma.user.findUnique({
    where: { id: userId },
    select: { role: true, status: true },
  });
  if (!target || target.role !== Role.ADMIN || target.status !== UserStatus.ACTIVE) return;

  const activeAdmins = await prisma.user.count({
    where: { role: Role.ADMIN, status: UserStatus.ACTIVE },
  });
  if (activeAdmins <= 1) {
    throw new AppError(ErrorCode.LAST_ADMIN_PROTECTED);
  }
}

export interface SuspensionBlockers {
  subordinates: { id: string; name: string; employeeNo: string }[];
  pendingApprovals: { stepId: string; requestType: string; requestId: string }[];
}

/**
 * 找出停用某使用者時會被牽連的對象。
 *
 * 停用一名仍是他人主管、或仍有待簽關卡的使用者，會讓下屬失去主管、
 * 讓單據卡在無人可簽的關卡，因此必須先指定接手者。
 */
export async function findSuspensionBlockers(
  prisma: PrismaClient,
  userId: string,
): Promise<SuspensionBlockers> {
  const [subordinates, steps] = await Promise.all([
    prisma.user.findMany({
      where: { managerId: userId, status: UserStatus.ACTIVE },
      select: { id: true, name: true, employeeNo: true },
    }),
    prisma.approvalStep.findMany({
      where: { approverId: userId, status: { in: ['waiting', 'pending'] } },
      select: { id: true, requestType: true, requestId: true },
    }),
  ]);

  return {
    subordinates,
    pendingApprovals: steps.map((s) => ({
      stepId: s.id,
      requestType: s.requestType,
      requestId: s.requestId,
    })),
  };
}

/** 將使用者連同關聯名稱轉為對外的完整資料。絕不包含密碼相關欄位。 */
export function toUserDetail(
  user: User & {
    department?: { name: string } | null;
    manager?: { name: string } | null;
    workSchedule?: { name: string } | null;
  },
): UserDetail {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    employeeNo: user.employeeNo,
    role: user.role as Role,
    status: user.status as UserStatus,
    locale: user.locale,
    hireDate: businessDateToString(user.hireDate),
    departmentId: user.departmentId,
    departmentName: user.department?.name ?? null,
    managerId: user.managerId,
    managerName: user.manager?.name ?? null,
    workScheduleId: user.workScheduleId,
    workScheduleName: user.workSchedule?.name ?? '',
    gender: user.gender as Gender,
    terminationDate: user.terminationDate ? businessDateToString(user.terminationDate) : null,
    mustChangePassword: user.mustChangePassword,
    createdAt: user.createdAt.toISOString(),
    updatedAt: user.updatedAt.toISOString(),
  };
}

/** 查詢使用者時一併帶出的關聯，供 toUserDetail 使用。 */
export const userDetailInclude = {
  department: { select: { name: true } },
  manager: { select: { name: true } },
  workSchedule: { select: { name: true } },
} satisfies Prisma.UserInclude;

/**
 * 取得預設班表的識別碼。
 *
 * 每位使用者都必須綁定班表；建立時未指定就套用預設班表。
 * 預設班表由 seed 建立，缺少它代表初始資料未就緒。
 */
export async function getDefaultWorkScheduleId(prisma: PrismaClient): Promise<string> {
  const schedule = await prisma.workSchedule.findFirst({
    where: { isDefault: true },
    select: { id: true },
  });
  if (!schedule) {
    throw new AppError(ErrorCode.NOT_FOUND, { params: { resource: 'default_work_schedule' } });
  }
  return schedule.id;
}

/** 檢查電子郵件與員工編號的唯一性，衝突時回傳對應的錯誤代碼。 */
export async function assertIdentifiersAvailable(
  prisma: PrismaClient,
  identifiers: { email?: string; employeeNo?: string },
  excludeUserId?: string,
): Promise<void> {
  if (identifiers.email) {
    const existing = await prisma.user.findUnique({
      where: { email: identifiers.email },
      select: { id: true },
    });
    if (existing && existing.id !== excludeUserId) {
      throw new AppError(ErrorCode.EMAIL_ALREADY_EXISTS);
    }
  }

  if (identifiers.employeeNo) {
    const existing = await prisma.user.findUnique({
      where: { employeeNo: identifiers.employeeNo },
      select: { id: true },
    });
    if (existing && existing.id !== excludeUserId) {
      throw new AppError(ErrorCode.EMPLOYEE_NO_ALREADY_EXISTS);
    }
  }
}
