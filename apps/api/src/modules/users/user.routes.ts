import {
  AuditAction,
  ErrorCode,
  Role,
  UserStatus,
  approvalPathSchema,
  changeUserStatusSchema,
  createUserSchema,
  listUsersQuerySchema,
  updateMyProfileSchema,
  updateUserSchema,
  type ApprovalPathInput,
  type ChangeUserStatusInput,
  type CreateUserInput,
  type ListUsersQuery,
  type Locale,
  type UpdateMyProfileInput,
  type UpdateUserInput,
} from '@ams/shared';
import type { Prisma, PrismaClient } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import type { Env } from '../../config/env';
import { AppError } from '../../lib/app-error';
import { businessDateToString, fromBusinessDate } from '../../lib/datetime';
import { grantStatutoryAnnualLeave } from '../balance/grant.service';
import { getApprovalPath, setApprovalPath } from '../departments/department.service';
import { generateTemporaryPassword, hashPassword } from '../../lib/password';
import {
  authenticate,
  requireAuth,
  requirePasswordChanged,
  requireRole,
} from '../../middleware/auth';
import { asyncHandler } from '../../middleware/error';
import { body, params, query, validate } from '../../middleware/validate';
import { revokeAllSessions } from '../auth/auth.service';
import type { MailPort } from '../mail/mail-port';
import {
  assertIdentifiersAvailable,
  assertNoManagerCycle,
  assertNotLastAdmin,
  findSuspensionBlockers,
  getDefaultWorkScheduleId,
  toUserDetail,
  userDetailInclude,
} from './user.service';
import { assertCanAccessUser } from './visibility.service';

export interface UserRouterDeps {
  prisma: PrismaClient;
  env: Env;
  mailer: MailPort;
}

const idParams = z.object({ id: z.string().uuid() });

/** 帳號邀請權杖的用途標記。 */
const INVITATION_PURPOSE = 'invitation';

export function createUserRouter({ prisma, env, mailer }: UserRouterDeps): Router {
  const router = Router();

  router.use(authenticate(env), requirePasswordChanged);

  /** 個人資料。schema 只收姓名與語系，其餘欄位會被忽略而非默默套用。 */
  router.get(
    '/me',
    asyncHandler(async (req, res) => {
      const { userId } = requireAuth(req);
      const user = await prisma.user.findUniqueOrThrow({
        where: { id: userId },
        include: userDetailInclude,
      });
      res.json({ user: toUserDetail(user) });
    }),
  );

  router.patch(
    '/me',
    validate({ body: updateMyProfileSchema }),
    asyncHandler(async (req, res) => {
      const { userId } = requireAuth(req);
      const input = body<UpdateMyProfileInput>(req);

      const user = await prisma.user.update({
        where: { id: userId },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.locale !== undefined ? { locale: input.locale } : {}),
        },
        include: userDetailInclude,
      });
      res.json({ user: toUserDetail(user) });
    }),
  );

  /** 語系偏好的專用端點，讓前端切換語系時不必送出整份個人資料。 */
  router.patch(
    '/me/locale',
    validate({ body: z.object({ locale: z.enum(['zh-TW', 'en']) }) }),
    asyncHandler(async (req, res) => {
      const { userId } = requireAuth(req);
      const { locale } = body<{ locale: Locale }>(req);

      await prisma.user.update({ where: { id: userId }, data: { locale } });
      res.json({ locale });
    }),
  );

  /** 單一使用者的資料。套用可視範圍：管理者、本人、其管理鏈上層。 */
  router.get(
    '/:id',
    validate({ params: idParams }),
    asyncHandler(async (req, res) => {
      const actor = requireAuth(req);
      const { id } = params<{ id: string }>(req);

      await assertCanAccessUser(prisma, actor, id);

      const user = await prisma.user.findUnique({ where: { id }, include: userDetailInclude });
      if (!user) throw new AppError(ErrorCode.NOT_FOUND);
      res.json({ user: toUserDetail(user) });
    }),
  );

  // 以下為管理者專屬
  router.use(requireRole('admin'));

  router.get(
    '/',
    validate({ query: listUsersQuerySchema }),
    asyncHandler(async (req, res) => {
      const q = query<ListUsersQuery>(req);

      const where: Prisma.UserWhereInput = {
        ...(q.departmentId ? { departmentId: q.departmentId } : {}),
        ...(q.status ? { status: q.status } : {}),
        ...(q.role ? { role: q.role } : {}),
        ...(q.keyword
          ? {
              OR: [
                { name: { contains: q.keyword, mode: 'insensitive' } },
                { email: { contains: q.keyword, mode: 'insensitive' } },
                { employeeNo: { contains: q.keyword, mode: 'insensitive' } },
              ],
            }
          : {}),
      };

      const [users, total] = await Promise.all([
        prisma.user.findMany({
          where,
          include: userDetailInclude,
          orderBy: { [q.sortBy]: q.sortOrder },
          skip: (q.page - 1) * q.pageSize,
          take: q.pageSize,
        }),
        prisma.user.count({ where }),
      ]);

      res.json({ items: users.map(toUserDetail), page: q.page, pageSize: q.pageSize, total });
    }),
  );

  /**
   * 新增使用者。
   *
   * 產生一次性密碼、標記為必須更改密碼，並寄出通知。寄信在交易提交之後進行：
   * 寄送失敗不得回滾使用者的建立，管理者可另行重送。
   */
  router.post(
    '/',
    validate({ body: createUserSchema }),
    asyncHandler(async (req, res) => {
      const actor = requireAuth(req);
      const input = body<CreateUserInput>(req);

      await assertIdentifiersAvailable(prisma, {
        email: input.email,
        employeeNo: input.employeeNo,
      });

      if (input.managerId) {
        const manager = await prisma.user.findUnique({ where: { id: input.managerId } });
        if (!manager) throw new AppError(ErrorCode.NOT_FOUND, { params: { field: 'managerId' } });
      }

      const workScheduleId = input.workScheduleId ?? (await getDefaultWorkScheduleId(prisma));
      const temporaryPassword = generateTemporaryPassword();
      const passwordHash = await hashPassword(temporaryPassword);

      const user = await prisma.$transaction(async (tx) => {
        const created = await tx.user.create({
          data: {
            email: input.email,
            name: input.name,
            employeeNo: input.employeeNo,
            passwordHash,
            role: input.role,
            status: UserStatus.ACTIVE,
            locale: input.locale ?? (env.DEFAULT_LOCALE as Locale),
            gender: input.gender,
            hireDate: fromBusinessDate(input.hireDate),
            departmentId: input.departmentId ?? null,
            managerId: input.managerId ?? null,
            workScheduleId,
            mustChangePassword: true,
          },
          include: userDetailInclude,
        });

        await tx.auditLog.create({
          data: {
            actorId: actor.userId,
            action: AuditAction.USER_CREATED,
            entityType: 'user',
            entityId: created.id,
            after: { email: created.email, employeeNo: created.employeeNo, role: created.role },
          },
        });

        // 到職日在過去的使用者，建立當下就依年資補核給特休，不必等每日維護作業
        await grantStatutoryAnnualLeave(tx, created.id);

        return created;
      });

      // 交易已提交，寄信失敗不影響使用者的建立
      await mailer.send({
        to: user.email,
        locale: user.locale as Locale,
        template: 'account_credentials',
        data: {
          name: user.name,
          email: user.email,
          temporaryPassword,
          loginUrl: env.APP_BASE_URL + '/login',
        },
      });

      const delivery = await prisma.emailLog.findFirst({
        where: { recipient: user.email, template: 'account_credentials' },
        orderBy: { createdAt: 'desc' },
        select: { status: true, errorMessage: true },
      });

      // 回應絕不含一次性密碼
      res.status(201).json({
        user: toUserDetail(user),
        emailDelivery: delivery ?? { status: 'sent', errorMessage: null },
      });
    }),
  );

  /**
   * 重新產生並寄出一次性密碼。
   *
   * 只適用於仍處於「必須更改密碼」狀態的使用者；重新產生後舊密碼立即失效。
   */
  router.post(
    '/:id/resend-credentials',
    validate({ params: idParams }),
    asyncHandler(async (req, res) => {
      const actor = requireAuth(req);
      const { id } = params<{ id: string }>(req);

      const user = await prisma.user.findUnique({ where: { id } });
      if (!user) throw new AppError(ErrorCode.NOT_FOUND);
      if (!user.mustChangePassword || user.status !== UserStatus.ACTIVE) {
        throw new AppError(ErrorCode.CREDENTIALS_RESEND_NOT_APPLICABLE);
      }

      const temporaryPassword = generateTemporaryPassword();
      const passwordHash = await hashPassword(temporaryPassword);

      await prisma.$transaction([
        // 覆寫密碼雜湊使舊的一次性密碼立即失效
        prisma.user.update({
          where: { id },
          data: {
            passwordHash,
            mustChangePassword: true,
            failedLoginAttempts: 0,
            lockedUntil: null,
          },
        }),
        prisma.passwordToken.updateMany({
          where: { userId: id, purpose: INVITATION_PURPOSE, usedAt: null },
          data: { usedAt: new Date() },
        }),
        prisma.auditLog.create({
          data: {
            actorId: actor.userId,
            action: AuditAction.CREDENTIALS_RESENT,
            entityType: 'user',
            entityId: id,
          },
        }),
      ]);

      await revokeAllSessions(prisma, id);

      await mailer.send({
        to: user.email,
        locale: user.locale as Locale,
        template: 'account_credentials',
        data: {
          name: user.name,
          email: user.email,
          temporaryPassword,
          loginUrl: env.APP_BASE_URL + '/login',
        },
      });

      res.status(202).json({ resent: true });
    }),
  );

  /**
   * 修改使用者。
   *
   * 管理關係的環路、唯一性衝突、以及「至少保留一名在職管理者」都在此攔截。
   */
  router.patch(
    '/:id',
    validate({ params: idParams, body: updateUserSchema }),
    asyncHandler(async (req, res) => {
      const actor = requireAuth(req);
      const { id } = params<{ id: string }>(req);
      const input = body<UpdateUserInput>(req);

      const existing = await prisma.user.findUnique({ where: { id } });
      if (!existing) throw new AppError(ErrorCode.NOT_FOUND);

      await assertIdentifiersAvailable(
        prisma,
        {
          ...(input.email !== undefined ? { email: input.email } : {}),
          ...(input.employeeNo !== undefined ? { employeeNo: input.employeeNo } : {}),
        },
        id,
      );

      if (input.managerId !== undefined) {
        await assertNoManagerCycle(prisma, id, input.managerId ?? null);
      }

      // 將管理者降級前，確認系統仍留有至少一名在職管理者
      if (input.role !== undefined && input.role !== Role.ADMIN) {
        await assertNotLastAdmin(prisma, id);
      }

      const user = await prisma.$transaction(async (tx) => {
        const updated = await tx.user.update({
          where: { id },
          data: {
            ...(input.email !== undefined ? { email: input.email } : {}),
            ...(input.name !== undefined ? { name: input.name } : {}),
            ...(input.employeeNo !== undefined ? { employeeNo: input.employeeNo } : {}),
            ...(input.departmentId !== undefined ? { departmentId: input.departmentId } : {}),
            ...(input.managerId !== undefined ? { managerId: input.managerId } : {}),
            ...(input.workScheduleId !== undefined ? { workScheduleId: input.workScheduleId } : {}),
            ...(input.hireDate !== undefined ? { hireDate: fromBusinessDate(input.hireDate) } : {}),
            ...(input.role !== undefined ? { role: input.role } : {}),
            ...(input.locale !== undefined ? { locale: input.locale } : {}),
            ...(input.gender !== undefined ? { gender: input.gender } : {}),
          },
          include: userDetailInclude,
        });

        await tx.auditLog.create({
          data: {
            actorId: actor.userId,
            action: AuditAction.USER_UPDATED,
            entityType: 'user',
            entityId: id,
            before: {
              email: existing.email,
              employeeNo: existing.employeeNo,
              role: existing.role,
              managerId: existing.managerId,
              departmentId: existing.departmentId,
            },
            after: {
              email: updated.email,
              employeeNo: updated.employeeNo,
              role: updated.role,
              managerId: updated.managerId,
              departmentId: updated.departmentId,
            },
          },
        });

        // 到職日修正後，立即補核給尚未核給的級距（已核給的期間會被冪等略過）
        if (input.hireDate !== undefined) await grantStatutoryAnnualLeave(tx, id);

        return updated;
      });

      res.json({ user: toUserDetail(user) });
    }),
  );

  /**
   * 變更使用者狀態（停用、離職、復職）。
   *
   * 停用一名仍是他人主管、或仍有待簽關卡的使用者，會讓下屬失去主管、讓單據卡在
   * 無人可簽的關卡。因此偵測到這些牽連時一律拒絕，並要求指定接手者。
   * 歷史資料一律保留，系統不提供實體刪除。
   */
  router.post(
    '/:id/status',
    validate({ params: idParams, body: changeUserStatusSchema }),
    asyncHandler(async (req, res) => {
      const actor = requireAuth(req);
      const { id } = params<{ id: string }>(req);
      const input = body<ChangeUserStatusInput>(req);

      const existing = await prisma.user.findUnique({ where: { id } });
      if (!existing) throw new AppError(ErrorCode.NOT_FOUND);

      const isDeactivating = input.status !== UserStatus.ACTIVE;

      // 離職日是人數與離職率回推各日在職者的依據，因此離職狀態必填；
      // 狀態離開離職時一併清空，避免留下與現況矛盾的日期。
      const isResigning = input.status === UserStatus.RESIGNED;
      if (isResigning && !input.terminationDate) {
        throw new AppError(ErrorCode.TERMINATION_DATE_REQUIRED);
      }
      if (isResigning) {
        const hireDate = businessDateToString(existing.hireDate);
        if (input.terminationDate! < hireDate) {
          throw new AppError(ErrorCode.TERMINATION_DATE_BEFORE_HIRE_DATE, {
            params: { hireDate, terminationDate: input.terminationDate! },
          });
        }
      }
      const terminationDate = isResigning ? fromBusinessDate(input.terminationDate!) : null;

      if (isDeactivating) {
        await assertNotLastAdmin(prisma, id);

        const blockers = await findSuspensionBlockers(prisma, id);

        if (blockers.subordinates.length > 0 && !input.subordinateTransferToId) {
          throw new AppError(ErrorCode.USER_HAS_SUBORDINATES, {
            params: {
              affected: blockers.subordinates.map((s) => s.name),
              count: blockers.subordinates.length,
            },
          });
        }
        if (blockers.pendingApprovals.length > 0 && !input.approvalTransferToId) {
          throw new AppError(ErrorCode.USER_HAS_PENDING_APPROVALS, {
            params: {
              affected: blockers.pendingApprovals.map((p) => p.requestId),
              count: blockers.pendingApprovals.length,
            },
          });
        }

        // 接手者必須是在職者，且不能是被停用的本人
        for (const transferTo of [input.subordinateTransferToId, input.approvalTransferToId]) {
          if (!transferTo) continue;
          if (transferTo === id) throw new AppError(ErrorCode.MANAGER_CYCLE);
          const candidate = await prisma.user.findUnique({ where: { id: transferTo } });
          if (!candidate || candidate.status !== UserStatus.ACTIVE) {
            throw new AppError(ErrorCode.NOT_FOUND, { params: { field: 'transferTo' } });
          }
        }
      }

      const user = await prisma.$transaction(async (tx) => {
        if (isDeactivating) {
          if (input.subordinateTransferToId) {
            await tx.user.updateMany({
              where: { managerId: id },
              data: { managerId: input.subordinateTransferToId },
            });
          }
          if (input.approvalTransferToId) {
            await tx.approvalStep.updateMany({
              where: { approverId: id, status: { in: ['waiting', 'pending'] } },
              data: { approverId: input.approvalTransferToId, reassignedFromId: id },
            });
          }
        }

        const updated = await tx.user.update({
          where: { id },
          data: { status: input.status, terminationDate },
          include: userDetailInclude,
        });

        await tx.auditLog.create({
          data: {
            actorId: actor.userId,
            action: AuditAction.USER_SUSPENDED,
            entityType: 'user',
            entityId: id,
            before: {
              status: existing.status,
              terminationDate: existing.terminationDate
                ? businessDateToString(existing.terminationDate)
                : null,
            },
            after: { status: input.status, terminationDate: input.terminationDate ?? null },
            reason: input.reason ?? null,
          },
        });

        return updated;
      });

      // 非在職者的工作階段一律撤銷，避免既有憑證繼續可用
      if (isDeactivating) {
        await revokeAllSessions(prisma, id);
      }

      res.json({ user: toUserDetail(user) });
    }),
  );

  /** 查詢停用某使用者會牽連到的對象，供前端在送出前預先顯示。 */
  router.get(
    '/:id/suspension-blockers',
    validate({ params: idParams }),
    asyncHandler(async (req, res) => {
      const { id } = params<{ id: string }>(req);
      res.json(await findSuspensionBlockers(prisma, id));
    }),
  );

  // --- 客製化簽核路徑 -----------------------------------------------------
  // 語意是「完全取代該員工的部門路徑」，不是在部門路徑上增減關卡。
  // 空陣列即移除客製化，回復適用其部門路徑。

  router.get(
    '/:id/approval-path',
    validate({ params: idParams }),
    asyncHandler(async (req, res) => {
      const { id } = params<{ id: string }>(req);
      const existing = await prisma.user.findUnique({ where: { id }, select: { id: true } });
      if (!existing) throw new AppError(ErrorCode.NOT_FOUND);
      res.json(await getApprovalPath(prisma, { userId: id }));
    }),
  );

  router.put(
    '/:id/approval-path',
    validate({ params: idParams, body: approvalPathSchema }),
    asyncHandler(async (req, res) => {
      const { id } = params<{ id: string }>(req);
      const { departmentIds } = body<ApprovalPathInput>(req);

      const existing = await prisma.user.findUnique({ where: { id }, select: { id: true } });
      if (!existing) throw new AppError(ErrorCode.NOT_FOUND);

      await setApprovalPath(prisma, { userId: id }, departmentIds);
      res.json(await getApprovalPath(prisma, { userId: id }));
    }),
  );

  return router;
}
