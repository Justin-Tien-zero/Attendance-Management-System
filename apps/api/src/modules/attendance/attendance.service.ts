import { AuditAction, ErrorCode, RequestStatus, type TodayClockState } from '@ams/shared';
import type { AttendanceRecord, PrismaClient } from '@prisma/client';
import { AppError } from '../../lib/app-error';
import {
  addDays,
  businessDateToString,
  fromBusinessDate,
  toBusinessDate,
} from '../../lib/datetime';
import type { PrismaTransaction } from '../../lib/prisma';
import { getHolidayMap, getUserSchedule } from '../calendar/calendar.service';
import { resolveWorkingDay, workedMinutes } from '../calendar/workday';
import { determineStatus, scheduledWindow, type LeaveInterval } from './status';

type Db = PrismaClient | PrismaTransaction;

/**
 * 打卡與出勤狀態。
 *
 * 狀態重算收斂在 recalculateStatus 一個地方：打卡、補登、假單核准／取消／撤銷
 * 全部呼叫它，避免四條路徑各自重寫判定而產生分歧。
 */

/** 取得與該工作日重疊的已核准假單時段。 */
async function approvedLeavesOn(
  db: Db,
  userId: string,
  workDate: string,
): Promise<LeaveInterval[]> {
  const schedule = await getUserSchedule(db as PrismaClient, userId);
  const window = scheduledWindow(workDate, schedule);

  return db.leaveRequest.findMany({
    where: {
      userId,
      status: RequestStatus.APPROVED,
      startAt: { lt: window.end },
      endAt: { gt: window.start },
    },
    select: { startAt: true, endAt: true },
  });
}

/**
 * 重算某使用者某工作日的出勤狀態。
 *
 * 沒有打卡紀錄時不建立資料列：缺勤由報表在查詢時推導。
 * 回傳更新後的紀錄，若無紀錄則回傳 null。
 */
export async function recalculateStatus(
  db: Db,
  userId: string,
  workDate: string,
  now: Date = new Date(),
): Promise<AttendanceRecord | null> {
  const record = await db.attendanceRecord.findUnique({
    where: { userId_workDate: { userId, workDate: fromBusinessDate(workDate) } },
  });
  if (!record) return null;

  const [schedule, holidays, leaves] = await Promise.all([
    getUserSchedule(db as PrismaClient, userId),
    getHolidayMap(db as PrismaClient, workDate, workDate),
    approvedLeavesOn(db, userId, workDate),
  ]);
  const workingDay = resolveWorkingDay(workDate, schedule, holidays.get(workDate) ?? null);

  const result = determineStatus({
    workDate,
    schedule,
    workingDay,
    clockInAt: record.clockInAt,
    clockOutAt: record.clockOutAt,
    approvedLeaves: leaves,
    now,
  });

  const minutes =
    record.clockInAt && record.clockOutAt
      ? workedMinutes(record.clockInAt, record.clockOutAt, schedule)
      : null;

  return db.attendanceRecord.update({
    where: { id: record.id },
    data: { status: result.status, workMinutes: minutes },
  });
}

/** 上班打卡。時間一律以伺服器為準，每個工作日只能打一次。 */
export async function clockIn(
  prisma: PrismaClient,
  userId: string,
  ip: string | null,
  now: Date = new Date(),
): Promise<AttendanceRecord> {
  const workDate = toBusinessDate(now);
  const existing = await prisma.attendanceRecord.findUnique({
    where: { userId_workDate: { userId, workDate: fromBusinessDate(workDate) } },
  });

  if (existing?.clockInAt) {
    throw new AppError(ErrorCode.ALREADY_CLOCKED_IN, {
      params: { clockInAt: existing.clockInAt.toISOString() },
    });
  }

  if (existing) {
    // 只有下班紀錄（由補登產生）的情形：補上上班時間
    await prisma.attendanceRecord.update({
      where: { id: existing.id },
      data: { clockInAt: now, clockInIp: ip },
    });
  } else {
    await prisma.attendanceRecord.create({
      data: {
        userId,
        workDate: fromBusinessDate(workDate),
        clockInAt: now,
        clockInIp: ip,
        status: 'normal',
      },
    });
  }

  const updated = await recalculateStatus(prisma, userId, workDate, now);
  if (!updated) throw new AppError(ErrorCode.INTERNAL_ERROR);
  return updated;
}

/**
 * 找出下班打卡應歸屬的紀錄。
 *
 * 優先找當日已上班的紀錄；找不到時往前一天找（跨日班於隔日凌晨下班）。
 * 前一天的紀錄只在尚未下班時才接受，避免下班打卡歸到錯誤的日子。
 */
async function findOpenRecordForClockOut(
  prisma: PrismaClient,
  userId: string,
  now: Date,
): Promise<AttendanceRecord | null> {
  const today = toBusinessDate(now);

  for (const workDate of [today, addDays(today, -1)]) {
    const record = await prisma.attendanceRecord.findUnique({
      where: { userId_workDate: { userId, workDate: fromBusinessDate(workDate) } },
    });
    if (record?.clockInAt && (workDate === today || !record.clockOutAt)) return record;
  }
  return null;
}

/** 下班打卡。未先上班打卡即拒絕；重複下班以最後一次為準。 */
export async function clockOut(
  prisma: PrismaClient,
  userId: string,
  ip: string | null,
  now: Date = new Date(),
): Promise<AttendanceRecord> {
  const record = await findOpenRecordForClockOut(prisma, userId, now);
  if (!record) throw new AppError(ErrorCode.NOT_CLOCKED_IN);

  await prisma.attendanceRecord.update({
    where: { id: record.id },
    data: { clockOutAt: now, clockOutIp: ip },
  });

  const updated = await recalculateStatus(
    prisma,
    userId,
    businessDateToString(record.workDate),
    now,
  );
  if (!updated) throw new AppError(ErrorCode.INTERNAL_ERROR);
  return updated;
}

/** 當日打卡狀態，供首頁顯示可執行的動作。 */
export async function todayState(
  prisma: PrismaClient,
  userId: string,
  now: Date = new Date(),
): Promise<TodayClockState> {
  const workDate = toBusinessDate(now);
  const [record, schedule, holidays] = await Promise.all([
    prisma.attendanceRecord.findUnique({
      where: { userId_workDate: { userId, workDate: fromBusinessDate(workDate) } },
    }),
    getUserSchedule(prisma, userId),
    getHolidayMap(prisma, workDate, workDate),
  ]);
  const workingDay = resolveWorkingDay(workDate, schedule, holidays.get(workDate) ?? null);

  let nextAction: TodayClockState['nextAction'] = 'clock_in';
  if (record?.clockInAt && !record.clockOutAt) nextAction = 'clock_out';
  else if (record?.clockInAt && record.clockOutAt) nextAction = null;

  return {
    workDate,
    clockInAt: record?.clockInAt?.toISOString() ?? null,
    clockOutAt: record?.clockOutAt?.toISOString() ?? null,
    status: (record?.status as TodayClockState['status']) ?? null,
    workMinutes: record?.workMinutes ?? null,
    nextAction,
    isWorkingDay: workingDay.isWorkingDay,
  };
}

export interface AdjustInput {
  userId: string;
  workDate: string;
  clockInAt?: Date | null;
  clockOutAt?: Date | null;
  note?: string;
  reason: string;
}

/**
 * 在既有交易內寫入打卡時間、留下稽核紀錄並重算狀態。
 *
 * 補卡核准的收尾必須在簽核的交易內完成（核准與寫入要嘛一起成立、要嘛一起失敗），
 * 因此把交易內的邏輯抽出來共用，避免補卡另寫一條打卡寫入路徑而與此處分歧。
 */
export async function applyAttendanceAdjustment(
  tx: PrismaTransaction,
  actorId: string,
  input: AdjustInput & {
    /** 由補卡申請寫入時指向該單；管理者直接補登時為 undefined */
    correctedByRequestId?: string;
    /** 管理者補登標記為人工調整；補卡寫入不標記，兩種來源在報表上可區分 */
    markManuallyAdjusted?: boolean;
  },
): Promise<AttendanceRecord> {
  const workDate = fromBusinessDate(input.workDate);

  const before = await tx.attendanceRecord.findUnique({
    where: { userId_workDate: { userId: input.userId, workDate } },
  });

  const data = {
    ...(input.clockInAt !== undefined ? { clockInAt: input.clockInAt } : {}),
    ...(input.clockOutAt !== undefined ? { clockOutAt: input.clockOutAt } : {}),
    ...(input.note !== undefined ? { note: input.note } : {}),
    ...(input.correctedByRequestId !== undefined
      ? { correctedByRequestId: input.correctedByRequestId }
      : {}),
    isManuallyAdjusted: input.markManuallyAdjusted ?? true,
  };

  const record = before
    ? await tx.attendanceRecord.update({ where: { id: before.id }, data })
    : await tx.attendanceRecord.create({
        data: { userId: input.userId, workDate, status: 'normal', ...data },
      });

  const snapshot = (r: AttendanceRecord | null) =>
    r
      ? {
          clockInAt: r.clockInAt?.toISOString() ?? null,
          clockOutAt: r.clockOutAt?.toISOString() ?? null,
        }
      : null;

  await tx.auditLog.create({
    data: {
      actorId,
      action: AuditAction.ATTENDANCE_ADJUSTED,
      entityType: 'attendance_record',
      entityId: record.id,
      before: snapshot(before) ?? undefined,
      after: snapshot(record) ?? undefined,
      reason: input.reason,
    },
  });

  const updated = await recalculateStatus(tx, input.userId, input.workDate);
  return updated ?? record;
}

/**
 * 管理者補登或修正。
 *
 * 留下含變更前後值與原因的稽核紀錄，標記為人工調整，並重算狀態。
 */
export async function adjustAttendance(
  prisma: PrismaClient,
  actorId: string,
  input: AdjustInput,
): Promise<AttendanceRecord> {
  return prisma.$transaction((tx) => applyAttendanceAdjustment(tx, actorId, input));
}
