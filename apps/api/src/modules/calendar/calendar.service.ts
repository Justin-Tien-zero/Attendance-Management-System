import { ErrorCode, type WorkingDayInfo } from '@ams/shared';
import type { PrismaClient } from '@prisma/client';
import { AppError } from '../../lib/app-error';
import { businessDateToString, datesBetween } from '../../lib/datetime';
import { resolveWorkingDay, type HolidaySpec, type ScheduleSpec } from './workday';

/**
 * 工作日查詢。
 *
 * 把「班表 + 行事曆」兩份資料一次撈齊後交給純函式判定，
 * 讓打卡、請假換算、加班檢核與報表都走同一條路徑。
 */

/** 取得使用者的班表。每位使用者都必須綁定班表，查不到代表資料異常。 */
export async function getUserSchedule(
  prisma: PrismaClient,
  userId: string,
): Promise<ScheduleSpec & { id: string; name: string }> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { workSchedule: true },
  });
  if (!user?.workSchedule) {
    throw new AppError(ErrorCode.NOT_FOUND, { params: { resource: 'work_schedule' } });
  }

  const s = user.workSchedule;
  return {
    id: s.id,
    name: s.name,
    startMinute: s.startMinute,
    endMinute: s.endMinute,
    breakStartMinute: s.breakStartMinute,
    breakEndMinute: s.breakEndMinute,
    lateGraceMinutes: s.lateGraceMinutes,
    earlyLeaveGraceMinutes: s.earlyLeaveGraceMinutes,
    workdays: s.workdays,
  };
}

/** 取得日期區間內的行事曆設定，以日期字串為鍵。 */
export async function getHolidayMap(
  prisma: PrismaClient,
  from: string,
  to: string,
): Promise<Map<string, HolidaySpec>> {
  const holidays = await prisma.holiday.findMany({
    where: {
      date: {
        gte: new Date(from + 'T00:00:00.000Z'),
        lte: new Date(to + 'T00:00:00.000Z'),
      },
    },
  });

  return new Map(
    holidays.map((h) => [businessDateToString(h.date), { type: h.type, name: h.name }]),
  );
}

/**
 * 取得某位使用者在日期區間內每一日的工作日資訊。
 *
 * 一次撈完班表與行事曆後在記憶體逐日判定，避免逐日查詢造成 N+1。
 */
export async function getWorkingDays(
  prisma: PrismaClient,
  userId: string,
  from: string,
  to: string,
): Promise<WorkingDayInfo[]> {
  const [schedule, holidays] = await Promise.all([
    getUserSchedule(prisma, userId),
    getHolidayMap(prisma, from, to),
  ]);

  return datesBetween(from, to).map((date) =>
    resolveWorkingDay(date, schedule, holidays.get(date) ?? null),
  );
}

/** 取得區間內屬於工作日的日期字串集合。 */
export async function getWorkingDateSet(
  prisma: PrismaClient,
  userId: string,
  from: string,
  to: string,
): Promise<Set<string>> {
  const days = await getWorkingDays(prisma, userId, from, to);
  return new Set(days.filter((d) => d.isWorkingDay).map((d) => d.date));
}

/** 判定單一日期是否為該使用者的工作日。 */
export async function isWorkingDay(
  prisma: PrismaClient,
  userId: string,
  date: string,
): Promise<WorkingDayInfo> {
  const days = await getWorkingDays(prisma, userId, date, date);
  const info = days[0];
  if (!info) throw new AppError(ErrorCode.NOT_FOUND, { params: { resource: 'working_day' } });
  return info;
}
