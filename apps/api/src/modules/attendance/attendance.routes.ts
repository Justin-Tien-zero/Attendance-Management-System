import {
  adjustAttendanceSchema,
  listAttendanceQuerySchema,
  myAttendanceQuerySchema,
  type AdjustAttendanceInput,
  type AttendanceRecordDetail,
  type ListAttendanceQuery,
} from '@ams/shared';
import type { AttendanceRecord, Prisma, PrismaClient } from '@prisma/client';
import { Router } from 'express';
import type { Env } from '../../config/env';
import { businessDateToString, fromBusinessDate } from '../../lib/datetime';
import {
  authenticate,
  requireAuth,
  requirePasswordChanged,
  requireRole,
} from '../../middleware/auth';
import { asyncHandler } from '../../middleware/error';
import { body, query, validate } from '../../middleware/validate';
import { assertCanAccessUser, visibleUserFilter } from '../users/visibility.service';
import { adjustAttendance, clockIn, clockOut, todayState } from './attendance.service';

export interface AttendanceRouterDeps {
  prisma: PrismaClient;
  env: Env;
}

function toDetail(record: AttendanceRecord & { user?: { name: string } }): AttendanceRecordDetail {
  return {
    id: record.id,
    userId: record.userId,
    userName: record.user?.name ?? '',
    workDate: businessDateToString(record.workDate),
    clockInAt: record.clockInAt?.toISOString() ?? null,
    clockOutAt: record.clockOutAt?.toISOString() ?? null,
    clockInIp: record.clockInIp,
    clockOutIp: record.clockOutIp,
    workMinutes: record.workMinutes,
    status: record.status as AttendanceRecordDetail['status'],
    isManuallyAdjusted: record.isManuallyAdjusted,
    note: record.note,
  };
}

/** 來源 IP。trust proxy 已開啟，req.ip 會是反向代理之後的真實位址。 */
function clientIp(req: { ip?: string }): string | null {
  return req.ip ?? null;
}

export function createAttendanceRouter({ prisma, env }: AttendanceRouterDeps): Router {
  const router = Router();

  router.use(authenticate(env), requirePasswordChanged);

  router.post(
    '/clock-in',
    asyncHandler(async (req, res) => {
      const { userId } = requireAuth(req);
      const record = await clockIn(prisma, userId, clientIp(req));
      res.status(201).json({ record: toDetail(record) });
    }),
  );

  router.post(
    '/clock-out',
    asyncHandler(async (req, res) => {
      const { userId } = requireAuth(req);
      const record = await clockOut(prisma, userId, clientIp(req));
      res.json({ record: toDetail(record) });
    }),
  );

  router.get(
    '/today',
    asyncHandler(async (req, res) => {
      const { userId } = requireAuth(req);
      res.json(await todayState(prisma, userId));
    }),
  );

  router.get(
    '/me',
    validate({ query: myAttendanceQuerySchema }),
    asyncHandler(async (req, res) => {
      const { userId } = requireAuth(req);
      const { from, to } = query<{ from: string; to: string }>(req);

      const records = await prisma.attendanceRecord.findMany({
        where: {
          userId,
          workDate: { gte: fromBusinessDate(from), lte: fromBusinessDate(to) },
        },
        orderBy: { workDate: 'asc' },
      });
      res.json({ items: records.map(toDetail) });
    }),
  );

  /** 部門出勤查詢。套用可視範圍：管理者看全部、主管看管理鏈下層。 */
  router.get(
    '/',
    validate({ query: listAttendanceQuerySchema }),
    asyncHandler(async (req, res) => {
      const actor = requireAuth(req);
      const q = query<ListAttendanceQuery>(req);

      // 指定使用者時先做可視範圍檢查，超出範圍直接拒絕而非回空
      if (q.userId) await assertCanAccessUser(prisma, actor, q.userId);

      const where: Prisma.AttendanceRecordWhereInput = {
        workDate: { gte: fromBusinessDate(q.from), lte: fromBusinessDate(q.to) },
        ...(q.userId ? { userId: q.userId } : await visibleUserFilter(prisma, actor)),
        ...(q.status ? { status: q.status } : {}),
        ...(q.departmentId ? { user: { departmentId: q.departmentId } } : {}),
      };

      const [records, total] = await Promise.all([
        prisma.attendanceRecord.findMany({
          where,
          include: { user: { select: { name: true } } },
          orderBy: [{ workDate: 'desc' }, { userId: 'asc' }],
          skip: (q.page - 1) * q.pageSize,
          take: q.pageSize,
        }),
        prisma.attendanceRecord.count({ where }),
      ]);

      res.json({ items: records.map(toDetail), page: q.page, pageSize: q.pageSize, total });
    }),
  );

  /** 管理者補登或修正。原因必填。 */
  router.post(
    '/adjust',
    requireRole('admin'),
    validate({ body: adjustAttendanceSchema }),
    asyncHandler(async (req, res) => {
      const actor = requireAuth(req);
      const input = body<AdjustAttendanceInput>(req);

      const record = await adjustAttendance(prisma, actor.userId, {
        userId: input.userId,
        workDate: input.workDate,
        ...(input.clockInAt !== undefined
          ? { clockInAt: input.clockInAt ? new Date(input.clockInAt) : null }
          : {}),
        ...(input.clockOutAt !== undefined
          ? { clockOutAt: input.clockOutAt ? new Date(input.clockOutAt) : null }
          : {}),
        ...(input.note !== undefined ? { note: input.note } : {}),
        reason: input.reason,
      });

      res.json({ record: toDetail(record) });
    }),
  );

  return router;
}
