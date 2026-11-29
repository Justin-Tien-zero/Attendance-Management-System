import { ErrorCode, type WorkingDayInfo } from '@ams/shared';
import type { PrismaClient, WorkSchedule } from '@prisma/client';
import { AppError } from '../../lib/app-error';
import { businessDateToString, datesBetween, fromBusinessDate } from '../../lib/datetime';
import type { PrismaTransaction } from '../../lib/prisma';
import {
  effectiveScheduleOf,
  resolveWorkingDay,
  type EffectiveSchedule,
  type HolidaySpec,
  type ScheduleIdentity,
  type ScheduleSpec,
} from './workday';

type Db = PrismaClient | PrismaTransaction;

/**
 * 工作日與逐日班表查詢。
 *
 * 把「基本班表 + 調班 + 行事曆」一次撈齊後交給純函式判定，
 * 讓打卡、請假換算、加班檢核與報表都走同一條路徑。
 *
 * 「某使用者某日適用的班表」只有 getScheduleResolver / getScheduleOn 這一個入口。
 * 基本班表（getBaseSchedule）只用於與日期無關的「天 ↔ 小時」換算；
 * 其餘任何依日期的計算都不得以基本班表代替，否則調班日會用錯班。
 */

/** 資料列 → 判定所需的班表欄位與識別。 */
export function scheduleSpecOf(s: WorkSchedule): ScheduleSpec & ScheduleIdentity {
  return {
    id: s.id,
    code: s.code,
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

/**
 * 取得使用者的基本班表（綁定在使用者身上的那一份）。
 *
 * 只供與日期無關的用途，例如特休與額度摘要的「一天＝幾小時」換算。
 * 依日期的計算一律改用 getScheduleResolver / getScheduleOn。
 */
export async function getBaseSchedule(
  db: Db,
  userId: string,
): Promise<ScheduleSpec & ScheduleIdentity> {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { workSchedule: true },
  });
  if (!user?.workSchedule) {
    throw new AppError(ErrorCode.NOT_FOUND, { params: { resource: 'work_schedule' } });
  }
  return scheduleSpecOf(user.workSchedule);
}

/** 某使用者在某區間內逐日適用的班表。查詢區間外的日期屬呼叫端的錯誤。 */
export type ScheduleResolver = (date: string) => EffectiveSchedule;

/**
 * 取得某使用者在區間內「每一日適用的班表」的查詢函式。
 *
 * 不論區間多長都只查兩次（基本班表、區間內的調班），之後在記憶體逐日解析。
 * 對區間外的日期呼叫會拋錯而非退回基本班表：靜默退回正是「調班日用錯班」
 * 這種最難察覺的錯誤的來源，寧可讓測試直接失敗。
 */
export async function getScheduleResolver(
  db: Db,
  userId: string,
  from: string,
  to: string,
): Promise<ScheduleResolver> {
  const [base, assignments] = await Promise.all([
    getBaseSchedule(db, userId),
    db.dailyShiftAssignment.findMany({
      where: { userId, workDate: { gte: fromBusinessDate(from), lte: fromBusinessDate(to) } },
      include: { workSchedule: true },
    }),
  ]);

  const byDate = new Map(
    assignments.map((a) => [businessDateToString(a.workDate), scheduleSpecOf(a.workSchedule)]),
  );

  return (date: string) => {
    if (date < from || date > to) {
      throw new Error(`班表查詢超出已載入的區間：${date} 不在 ${from}～${to} 之內`);
    }
    return effectiveScheduleOf(base, byDate.get(date) ?? null);
  };
}

/** 取得某使用者某一日適用的班表。 */
export async function getScheduleOn(
  db: Db,
  userId: string,
  date: string,
): Promise<EffectiveSchedule> {
  const resolve = await getScheduleResolver(db, userId, date, date);
  return resolve(date);
}

/** 取得日期區間內的行事曆設定，以日期字串為鍵。 */
export async function getHolidayMap(
  db: Db,
  from: string,
  to: string,
): Promise<Map<string, HolidaySpec>> {
  const holidays = await db.holiday.findMany({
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

/** 以該日適用的班表判定工作日，並補上班表識別。 */
export function workingDayOf(
  date: string,
  schedule: EffectiveSchedule,
  holiday: HolidaySpec | null,
): WorkingDayInfo {
  return {
    ...resolveWorkingDay(date, schedule, holiday),
    scheduleId: schedule.id,
    scheduleCode: schedule.code,
    scheduleName: schedule.name,
    isAdjusted: schedule.isAdjusted,
  };
}

/**
 * 取得某位使用者在日期區間內每一日的工作日資訊。
 *
 * 一次撈完班表、調班與行事曆後在記憶體逐日判定，避免逐日查詢造成 N+1。
 */
export async function getWorkingDays(
  db: Db,
  userId: string,
  from: string,
  to: string,
): Promise<WorkingDayInfo[]> {
  const [scheduleOn, holidays] = await Promise.all([
    getScheduleResolver(db, userId, from, to),
    getHolidayMap(db, from, to),
  ]);

  return datesBetween(from, to).map((date) =>
    workingDayOf(date, scheduleOn(date), holidays.get(date) ?? null),
  );
}

/** 取得區間內屬於工作日的日期字串集合。 */
export async function getWorkingDateSet(
  db: Db,
  userId: string,
  from: string,
  to: string,
): Promise<Set<string>> {
  const days = await getWorkingDays(db, userId, from, to);
  return new Set(days.filter((d) => d.isWorkingDay).map((d) => d.date));
}

/** 判定單一日期是否為該使用者的工作日。 */
export async function isWorkingDay(db: Db, userId: string, date: string): Promise<WorkingDayInfo> {
  const days = await getWorkingDays(db, userId, date, date);
  const info = days[0];
  if (!info) throw new AppError(ErrorCode.NOT_FOUND, { params: { resource: 'working_day' } });
  return info;
}
