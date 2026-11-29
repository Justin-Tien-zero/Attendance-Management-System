import {
  ErrorCode,
  MissingPunchSide,
  MissingPunchTimeSource,
  RequestStatus,
  RequestType,
  timeToMinutes,
  type MissingPunchQuota,
} from '@ams/shared';
import type { MissingPunchRequest, PrismaClient } from '@prisma/client';
import { AppError } from '../../lib/app-error';
import {
  atMinuteOfDay,
  businessDateToString,
  diffDays,
  fromBusinessDate,
  minuteOfDay,
  toBusinessDate,
} from '../../lib/datetime';
import type { PrismaTransaction } from '../../lib/prisma';
import { getSettings } from '../../lib/settings';
import { expandApprovalSteps, invalidatePendingSteps } from '../approval/expand.service';
import { getScheduleOn, isWorkingDay } from '../calendar/calendar.service';
import { scheduledWindow } from './status';
import { applyAttendanceAdjustment } from './attendance.service';

/**
 * 補卡申請。
 *
 * 三項規則（期限、每月次數、時刻來源）只在員工自助的建立路徑上檢核；
 * 管理者的直接補登走 adjustAttendance()，完全不經過這裡，
 * 兩條路徑在程式上就是分開的，不需要用旗標去關閉檢核。
 */

type Db = PrismaClient | PrismaTransaction;

export interface CreateMissingPunchInput {
  userId: string;
  workDate: string;
  side: MissingPunchSide;
  /** 自行輸入模式的時刻（HH:mm）。套用班表模式時會被忽略 */
  punchTime?: string;
  reason: string;
  now?: Date;
}

/** 該補卡日期所屬月份的起訖業務日期。 */
function monthRangeOf(workDate: string): { from: Date; to: Date } {
  const [year, month] = workDate.split('-').map(Number);
  const first = `${year}-${String(month).padStart(2, '0')}-01`;
  const lastDay = new Date(Date.UTC(year!, month!, 0)).getUTCDate();
  const last = `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
  return { from: fromBusinessDate(first), to: fromBusinessDate(last) };
}

/** 佔用次數的單據狀態：待簽核與已核准都算，避免連送多張規避上限。 */
const QUOTA_STATUSES = [RequestStatus.PENDING, RequestStatus.APPROVED];

/** 某使用者在補卡日期所屬月份已使用的補卡次數。 */
export async function usedCountInMonth(
  db: Db,
  userId: string,
  workDate: string,
  excludeRequestId?: string,
): Promise<number> {
  const { from, to } = monthRangeOf(workDate);
  return db.missingPunchRequest.count({
    where: {
      userId,
      status: { in: QUOTA_STATUSES },
      workDate: { gte: from, lte: to },
      ...(excludeRequestId ? { id: { not: excludeRequestId } } : {}),
    },
  });
}

/** 依該日適用的班表（含調班）取得該側別的預設時刻。 */
async function scheduledPunchAt(
  db: Db,
  userId: string,
  workDate: string,
  side: MissingPunchSide,
): Promise<Date> {
  const schedule = await getScheduleOn(db, userId, workDate);
  const window = scheduledWindow(workDate, schedule);
  return side === MissingPunchSide.CLOCK_IN ? window.start : window.end;
}

/**
 * 送出前的額度與規則查詢，供前端顯示剩餘次數並決定是否顯示時刻欄位。
 */
export async function getMissingPunchQuota(
  db: Db,
  userId: string,
  workDate: string,
  side: MissingPunchSide,
): Promise<MissingPunchQuota> {
  const settings = await getSettings(db as PrismaClient);
  const used = await usedCountInMonth(db, userId, workDate);
  const timeSource = settings.missingPunchTimeSource as MissingPunchTimeSource;
  const limit = settings.missingPunchMonthlyLimit;

  return {
    monthlyLimit: limit,
    used,
    remaining: limit === 0 ? null : Math.max(0, limit - used),
    deadlineDays: settings.missingPunchDeadlineDays,
    timeSource,
    scheduledTime:
      timeSource === MissingPunchTimeSource.SCHEDULE
        ? formatMinute(await scheduledPunchAt(db, userId, workDate, side))
        : null,
  };
}

function formatMinute(at: Date): string {
  const m = minuteOfDay(at);
  return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
}

/**
 * 建立補卡申請並展開簽核關卡。
 *
 * 檢核順序刻意由「與設定無關的事實」到「可調規則」：日期合法性與重複性先判斷，
 * 使用者才不會在改設定後看到不同的錯誤訊息。
 */
export async function createMissingPunchRequest(
  prisma: PrismaClient,
  input: CreateMissingPunchInput,
): Promise<MissingPunchRequest> {
  const now = input.now ?? new Date();
  const today = toBusinessDate(now);

  if (input.workDate > today) {
    throw new AppError(ErrorCode.MISSING_PUNCH_DATE_IN_FUTURE, {
      params: { workDate: input.workDate, today },
    });
  }

  const workingDay = await isWorkingDay(prisma, input.userId, input.workDate);
  if (!workingDay.isWorkingDay) {
    throw new AppError(ErrorCode.MISSING_PUNCH_DATE_NOT_WORKDAY, {
      params: { workDate: input.workDate },
    });
  }

  // 該側已有打卡紀錄時，修正既有時間屬於管理者的補登範圍
  const record = await prisma.attendanceRecord.findUnique({
    where: {
      userId_workDate: { userId: input.userId, workDate: fromBusinessDate(input.workDate) },
    },
  });
  const existingPunch =
    input.side === MissingPunchSide.CLOCK_IN ? record?.clockInAt : record?.clockOutAt;
  if (existingPunch) {
    throw new AppError(ErrorCode.PUNCH_ALREADY_EXISTS, { params: { side: input.side } });
  }

  const duplicate = await prisma.missingPunchRequest.findFirst({
    where: {
      userId: input.userId,
      workDate: fromBusinessDate(input.workDate),
      side: input.side,
      status: RequestStatus.PENDING,
    },
  });
  if (duplicate) {
    throw new AppError(ErrorCode.MISSING_PUNCH_ALREADY_REQUESTED, {
      params: { requestId: duplicate.id },
    });
  }

  const settings = await getSettings(prisma);

  // 補卡期限：0 表示不限
  if (settings.missingPunchDeadlineDays > 0) {
    const daysAgo = diffDays(input.workDate, today);
    if (daysAgo > settings.missingPunchDeadlineDays) {
      throw new AppError(ErrorCode.MISSING_PUNCH_DEADLINE_EXCEEDED, {
        params: { deadlineDays: settings.missingPunchDeadlineDays, daysAgo },
      });
    }
  }

  // 每月次數上限：0 表示不限
  if (settings.missingPunchMonthlyLimit > 0) {
    const used = await usedCountInMonth(prisma, input.userId, input.workDate);
    if (used >= settings.missingPunchMonthlyLimit) {
      throw new AppError(ErrorCode.MISSING_PUNCH_MONTHLY_LIMIT_EXCEEDED, {
        params: { limit: settings.missingPunchMonthlyLimit, used },
      });
    }
  }

  const punchAt = await resolvePunchAt(prisma, input, settings.missingPunchTimeSource);

  return prisma.$transaction(async (tx) => {
    const request = await tx.missingPunchRequest.create({
      data: {
        userId: input.userId,
        workDate: fromBusinessDate(input.workDate),
        side: input.side,
        punchAt,
        reason: input.reason,
        status: RequestStatus.PENDING,
      },
    });

    await expandApprovalSteps(tx, {
      requestType: RequestType.MISSING_PUNCH,
      requestId: request.id,
      requesterId: input.userId,
    });

    return request;
  });
}

/**
 * 決定補登的時間點。
 *
 * 套用班表模式時忽略使用者送出的時刻——前端可能因快取仍帶著舊欄位，
 * 忽略比拒絕更不擾民，且時刻本來就由伺服端說了算。
 */
async function resolvePunchAt(
  prisma: PrismaClient,
  input: CreateMissingPunchInput,
  timeSource: string,
): Promise<Date> {
  if (timeSource === MissingPunchTimeSource.SCHEDULE) {
    return scheduledPunchAt(prisma, input.userId, input.workDate, input.side);
  }

  if (!input.punchTime) {
    throw new AppError(ErrorCode.VALIDATION_FAILED, {
      fields: [{ field: 'punchTime', code: 'required' }],
    });
  }

  const punchAt = atMinuteOfDay(input.workDate, timeToMinutes(input.punchTime));
  const schedule = await getScheduleOn(prisma, input.userId, input.workDate);
  const window = scheduledWindow(input.workDate, schedule);
  if (punchAt < window.start || punchAt > window.end) {
    throw new AppError(ErrorCode.MISSING_PUNCH_TIME_OUTSIDE_SHIFT, {
      params: { punchTime: input.punchTime },
    });
  }
  return punchAt;
}

/**
 * 補卡單最後一關的收尾：寫入打卡、重判狀態，並把該筆出勤紀錄指回這張單。
 *
 * 在簽核的交易內執行，核准與寫入要嘛一起成立、要嘛一起失敗。
 * 回傳申請人 id，與請假、加班的收尾函式形狀一致。
 */
export async function finalizeMissingPunch(
  tx: PrismaTransaction,
  requestId: string,
  now: Date,
): Promise<string> {
  const request = await tx.missingPunchRequest.findUniqueOrThrow({ where: { id: requestId } });
  const workDate = businessDateToString(request.workDate);

  await applyAttendanceAdjustment(tx, request.userId, {
    userId: request.userId,
    workDate,
    ...(request.side === MissingPunchSide.CLOCK_IN
      ? { clockInAt: request.punchAt }
      : { clockOutAt: request.punchAt }),
    reason: request.reason,
    correctedByRequestId: request.id,
    // 補卡不標記為人工調整：那是管理者直接補登的標記，兩種來源要能區分
    markManuallyAdjusted: false,
  });

  await tx.missingPunchRequest.update({
    where: { id: requestId },
    data: { status: RequestStatus.APPROVED, closedAt: now },
  });

  return request.userId;
}

/** 取消補卡申請。僅待簽核中的單可取消，取消後不寫入任何打卡紀錄。 */
export async function cancelMissingPunchRequest(
  prisma: PrismaClient,
  requestId: string,
  actorId: string,
  reason?: string,
): Promise<MissingPunchRequest> {
  return prisma.$transaction(async (tx) => {
    const request = await tx.missingPunchRequest.findUnique({ where: { id: requestId } });
    if (!request) throw new AppError(ErrorCode.NOT_FOUND);
    if (request.userId !== actorId) throw new AppError(ErrorCode.FORBIDDEN);
    if (request.status !== RequestStatus.PENDING) {
      throw new AppError(ErrorCode.NOT_CANCELLABLE, { params: { status: request.status } });
    }

    await invalidatePendingSteps(tx, RequestType.MISSING_PUNCH, requestId);

    return tx.missingPunchRequest.update({
      where: { id: requestId },
      data: {
        status: RequestStatus.CANCELLED,
        closedAt: new Date(),
        ...(reason ? { closeReason: reason } : {}),
      },
    });
  });
}
