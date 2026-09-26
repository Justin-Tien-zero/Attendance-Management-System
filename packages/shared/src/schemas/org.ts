import { z } from 'zod';
import { Gender, Role, UserStatus } from '../enums';
import {
  idSchema,
  isoDateSchema,
  localeSchema,
  paginationQuerySchema,
  reasonSchema,
  sortOrderSchema,
  trimmedString,
} from './common';

/** 部門。 */
export const createDepartmentSchema = z.object({
  name: trimmedString(100),
  parentId: idSchema.nullable().optional(),
});
export type CreateDepartmentInput = z.infer<typeof createDepartmentSchema>;

export const updateDepartmentSchema = createDepartmentSchema.partial().extend({
  isActive: z.boolean().optional(),
});
export type UpdateDepartmentInput = z.infer<typeof updateDepartmentSchema>;

export interface DepartmentNode {
  id: string;
  name: string;
  parentId: string | null;
  isActive: boolean;
  memberCount: number;
  children: DepartmentNode[];
}

/** 使用者。 */
export const roleSchema = z.nativeEnum(Role);
export const userStatusSchema = z.nativeEnum(UserStatus);
export const genderSchema = z.nativeEnum(Gender);

export const createUserSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  name: trimmedString(100),
  employeeNo: trimmedString(50),
  departmentId: idSchema.nullable().optional(),
  managerId: idSchema.nullable().optional(),
  workScheduleId: idSchema.optional(),
  hireDate: isoDateSchema,
  role: roleSchema.default(Role.EMPLOYEE),
  locale: localeSchema.optional(),
  gender: genderSchema.default(Gender.UNDISCLOSED),
});
export type CreateUserInput = z.infer<typeof createUserSchema>;

/** 修改使用者。所有欄位皆為選填，只更新有提供的部分。 */
export const updateUserSchema = z.object({
  email: z.string().trim().toLowerCase().email().optional(),
  name: trimmedString(100).optional(),
  employeeNo: trimmedString(50).optional(),
  departmentId: idSchema.nullable().optional(),
  managerId: idSchema.nullable().optional(),
  workScheduleId: idSchema.optional(),
  hireDate: isoDateSchema.optional(),
  role: roleSchema.optional(),
  locale: localeSchema.optional(),
  gender: genderSchema.optional(),
});
export type UpdateUserInput = z.infer<typeof updateUserSchema>;

/**
 * 變更使用者狀態。
 * 停用仍有下屬或待簽關卡的使用者時，必須指定接手者。
 */
export const changeUserStatusSchema = z.object({
  status: userStatusSchema,
  /** 離職日。狀態為離職時必填，其餘狀態會被忽略並清空既有值 */
  terminationDate: isoDateSchema.optional(),
  /** 接手其下屬的直屬主管 */
  subordinateTransferToId: idSchema.optional(),
  /** 接手其待簽關卡的簽核人 */
  approvalTransferToId: idSchema.optional(),
  reason: reasonSchema.optional(),
});
export type ChangeUserStatusInput = z.infer<typeof changeUserStatusSchema>;

export const listUsersQuerySchema = paginationQuerySchema.extend({
  keyword: z.string().trim().max(100).optional(),
  departmentId: idSchema.optional(),
  status: userStatusSchema.optional(),
  role: roleSchema.optional(),
  sortBy: z.enum(['name', 'employeeNo', 'hireDate', 'email']).default('employeeNo'),
  sortOrder: sortOrderSchema,
});
export type ListUsersQuery = z.infer<typeof listUsersQuerySchema>;

/** 使用者的完整資料。密碼相關欄位一律不在此結構中。 */
export interface UserDetail {
  id: string;
  email: string;
  name: string;
  employeeNo: string;
  role: Role;
  status: UserStatus;
  locale: string;
  hireDate: string;
  departmentId: string | null;
  departmentName: string | null;
  managerId: string | null;
  managerName: string | null;
  workScheduleId: string;
  workScheduleName: string;
  gender: Gender;
  /** 離職日。僅離職狀態的使用者有值 */
  terminationDate: string | null;
  mustChangePassword: boolean;
  createdAt: string;
  updatedAt: string;
}

/** 一般使用者可自行修改的個人資料。角色、部門、主管、到職日、班表皆不在內。 */
export const updateMyProfileSchema = z.object({
  name: trimmedString(100).optional(),
  locale: localeSchema.optional(),
});
export type UpdateMyProfileInput = z.infer<typeof updateMyProfileSchema>;
