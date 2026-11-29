import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';

/** 整合測試的資料建立輔助。只填必要欄位，其餘由呼叫端覆寫。 */

let counter = 0;
const seq = () => ++counter;

export async function createDepartment(
  prisma: PrismaClient,
  overrides: Partial<{ name: string; parentId: string | null }> = {},
) {
  return prisma.department.create({
    data: {
      name: overrides.name ?? '部門' + seq(),
      parentId: overrides.parentId ?? null,
    },
  });
}

/** 建立班表。未指定時為 09:00-18:00、休息 12:00-13:00、遲到緩衝 10 分、週一至週五。 */
export async function createWorkSchedule(
  prisma: PrismaClient,
  overrides: Partial<{
    name: string;
    code: string | null;
    startMinute: number;
    endMinute: number;
    breakStartMinute: number;
    breakEndMinute: number;
    lateGraceMinutes: number;
    earlyLeaveGraceMinutes: number;
    workdays: number[];
    isDefault: boolean;
  }> = {},
) {
  return prisma.workSchedule.create({
    data: {
      name: overrides.name ?? '班表' + seq(),
      code: overrides.code ?? null,
      startMinute: overrides.startMinute ?? 9 * 60,
      endMinute: overrides.endMinute ?? 18 * 60,
      breakStartMinute: overrides.breakStartMinute ?? 12 * 60,
      breakEndMinute: overrides.breakEndMinute ?? 13 * 60,
      lateGraceMinutes: overrides.lateGraceMinutes ?? 10,
      earlyLeaveGraceMinutes: overrides.earlyLeaveGraceMinutes ?? 0,
      workdays: overrides.workdays ?? [1, 2, 3, 4, 5],
      isDefault: overrides.isDefault ?? false,
    },
  });
}

export async function createUser(
  prisma: PrismaClient,
  overrides: Partial<{
    email: string;
    employeeNo: string;
    name: string;
    role: string;
    status: string;
    locale: string;
    hireDate: Date;
    terminationDate: Date | null;
    gender: string;
    departmentId: string | null;
    managerId: string | null;
    mustChangePassword: boolean;
    workScheduleId: string;
  }> = {},
) {
  const n = seq();
  // 每位使用者都必須綁定班表；未指定時就地建立一份
  const workScheduleId = overrides.workScheduleId ?? (await createWorkSchedule(prisma)).id;

  return prisma.user.create({
    data: {
      email: overrides.email ?? 'user' + n + '-' + randomUUID().slice(0, 8) + '@example.com',
      employeeNo: overrides.employeeNo ?? 'E' + String(n).padStart(5, '0'),
      name: overrides.name ?? '員工' + n,
      passwordHash: 'not-a-real-hash',
      role: overrides.role ?? 'employee',
      status: overrides.status ?? 'active',
      locale: overrides.locale ?? 'zh-TW',
      hireDate: overrides.hireDate ?? new Date('2024-01-01'),
      terminationDate: overrides.terminationDate ?? null,
      gender: overrides.gender ?? 'undisclosed',
      departmentId: overrides.departmentId ?? null,
      managerId: overrides.managerId ?? null,
      mustChangePassword: overrides.mustChangePassword ?? false,
      workScheduleId,
    },
  });
}

/** 建立打卡紀錄。workDate 以 YYYY-MM-DD 字串指定。 */
export async function createAttendanceRecord(
  prisma: PrismaClient,
  userId: string,
  workDate: string,
  overrides: Partial<{
    clockInAt: Date | null;
    clockOutAt: Date | null;
    clockInIp: string | null;
    clockOutIp: string | null;
    workMinutes: number | null;
    status: string;
    isManuallyAdjusted: boolean;
  }> = {},
) {
  return prisma.attendanceRecord.create({
    data: {
      userId,
      workDate: new Date(workDate + 'T00:00:00Z'),
      clockInAt: overrides.clockInAt ?? null,
      clockOutAt: overrides.clockOutAt ?? null,
      clockInIp: overrides.clockInIp ?? null,
      clockOutIp: overrides.clockOutIp ?? null,
      workMinutes: overrides.workMinutes ?? null,
      status: overrides.status ?? 'normal',
      isManuallyAdjusted: overrides.isManuallyAdjusted ?? false,
    },
  });
}

/** 建立逐日調班。workDate 以 YYYY-MM-DD 字串指定。 */
export async function createShiftAssignment(
  prisma: PrismaClient,
  userId: string,
  workDate: string,
  workScheduleId: string,
  assignedById: string | null = null,
) {
  return prisma.dailyShiftAssignment.create({
    data: { userId, workDate: new Date(workDate + 'T00:00:00Z'), workScheduleId, assignedById },
  });
}

/** 授予某使用者若干部門的調班權限。 */
export async function grantShiftEditor(
  prisma: PrismaClient,
  userId: string,
  departmentIds: string[],
) {
  await prisma.shiftEditorDepartment.createMany({
    data: departmentIds.map((departmentId) => ({ userId, departmentId })),
  });
}
