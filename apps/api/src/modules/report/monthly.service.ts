import {
  AttendanceStatus,
  RequestStatus,
  type AttendanceSummary,
  type DailyAttendanceRow,
  type MonthlyReport,
} from '@ams/shared';
import type { PrismaClient } from '@prisma/client';
import { datesInMonth, fromBusinessDate, toBusinessDate } from '../../lib/datetime';
import { isAbsentDay } from '../attendance/absence';
import { scheduledWindow } from '../attendance/status';
import { effectiveWindow } from '../attendance/status';
import { getHolidayMap, getScheduleResolver } from '../calendar/calendar.service';
import { lateMinutes, earlyLeaveMinutes, resolveWorkingDay } from '../calendar/workday';
import { minuteOfDay } from '../../lib/datetime';

/**
 * 月度出勤報表。
 *
 * 所有數字皆由打卡、假單、加班的原始紀錄即時計算，不依賴預先彙總。
 * 「缺勤」在查詢時推導：工作日、無打卡、且無已核准假單涵蓋整日。
 */

function monthRange(year: number, month: number) {
  const dates = datesInMonth(year, month);
  return { dates, from: dates[0]!, to: dates[dates.length - 1]! };
}

export async function buildMonthlyReport(
  prisma: PrismaClient,
  userId: string,
  year: number,
  month: number,
  now: Date = new Date(),
): Promise<MonthlyReport> {
  const { dates, from, to } = monthRange(year, month);
  const today = toBusinessDate(now);

  const [user, scheduleOn, holidays, records, leaves, overtimes] = await Promise.all([
    prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: { department: { select: { name: true } } },
    }),
    getScheduleResolver(prisma, userId, from, to),
    getHolidayMap(prisma, from, to),
    prisma.attendanceRecord.findMany({
      where: { userId, workDate: { gte: fromBusinessDate(from), lte: fromBusinessDate(to) } },
    }),
    prisma.leaveRequest.findMany({
      where: {
        userId,
        status: RequestStatus.APPROVED,
        startAt: { lte: new Date(fromBusinessDate(to).getTime() + 2 * 86_400_000) },
        endAt: { gte: fromBusinessDate(from) },
      },
      include: { leaveType: { select: { code: true } } },
    }),
    prisma.overtimeRequest.findMany({
      where: {
        userId,
        status: RequestStatus.APPROVED,
        workDate: { gte: fromBusinessDate(from), lte: fromBusinessDate(to) },
      },
    }),
  ]);

  const recordByDate = new Map(records.map((r) => [r.workDate.toISOString().slice(0, 10), r]));
  const overtimeByDate = new Map(overtimes.map((o) => [o.workDate.toISOString().slice(0, 10), o]));

  const summary: AttendanceSummary = {
    userId,
    userName: user.name,
    employeeNo: user.employeeNo,
    departmentName: user.department?.name ?? null,
    expectedDays: 0,
    attendedDays: 0,
    workMinutes: 0,
    lateCount: 0,
    lateMinutes: 0,
    earlyLeaveCount: 0,
    earlyLeaveMinutes: 0,
    missingPunchDays: 0,
    absentDays: 0,
    correctedDays: 0,
    leaveMinutesByType: {},
    leaveMinutes: 0,
    overtimeMinutes: 0,
    overtimeCompOffMinutes: 0,
    overtimePaymentMinutes: 0,
  };

  const days: DailyAttendanceRow[] = [];

  for (const date of dates) {
    // 每一天以該日適用的班表（含調班）判定，不以基本班表代表整個月
    const schedule = scheduleOn(date);
    const info = resolveWorkingDay(date, schedule, holidays.get(date) ?? null);
    const record = recordByDate.get(date);
    const window = scheduledWindow(date, schedule);

    // 該日涵蓋的已核准假單（以班表時間窗交集）
    const dayLeaves = leaves.filter((l) => l.startAt < window.end && l.endAt > window.start);
    const effective = effectiveWindow(
      window,
      dayLeaves.map((l) => ({ startAt: l.startAt, endAt: l.endAt })),
    );
    const primaryLeave = dayLeaves[0] ?? null;
    let leaveMinutesToday = 0;
    if (info.isWorkingDay && dayLeaves.length > 0) {
      const { leaveMinutesOnDay } = await import('../leave/duration');
      for (const l of dayLeaves) {
        const m = leaveMinutesOnDay(date, l.startAt, l.endAt, schedule);
        leaveMinutesToday += m;
        summary.leaveMinutesByType[l.leaveType.code] =
          (summary.leaveMinutesByType[l.leaveType.code] ?? 0) + m;
      }
      summary.leaveMinutes += leaveMinutesToday;
    }

    const ot = overtimeByDate.get(date);
    const otMinutes = ot ? (ot.approvedMinutes ?? ot.requestedMinutes) : 0;
    if (ot) {
      summary.overtimeMinutes += otMinutes;
      if (ot.compensationType === 'comp_off') summary.overtimeCompOffMinutes += otMinutes;
      else summary.overtimePaymentMinutes += otMinutes;
    }

    let status: DailyAttendanceRow['status'] =
      (record?.status as AttendanceStatus | undefined) ?? AttendanceStatus.NON_WORKING_DAY;

    if (info.isWorkingDay) {
      summary.expectedDays += 1;
      if (record) {
        summary.attendedDays += record.clockInAt ? 1 : 0;
        summary.workMinutes += record.workMinutes ?? 0;
        if (record.clockInAt && !effective.fullyOnLeave) {
          const late = lateMinutes(
            { ...schedule, startMinute: minuteOfDay(effective.start) },
            minuteOfDay(record.clockInAt),
          );
          if (late > 0) {
            summary.lateCount += 1;
            summary.lateMinutes += late;
          }
        }
        if (record.clockOutAt && !effective.fullyOnLeave) {
          const early = earlyLeaveMinutes(
            { ...schedule, endMinute: minuteOfDay(effective.end) },
            minuteOfDay(record.clockOutAt),
          );
          if (early > 0) {
            summary.earlyLeaveCount += 1;
            summary.earlyLeaveMinutes += early;
          }
        }
        if (record.status === AttendanceStatus.MISSING_PUNCH) summary.missingPunchDays += 1;
        // 補卡核准後該日狀態已轉正常，仍另計一次，管理者才看得出誰常忘記打卡
        if (record.correctedByRequestId) summary.correctedDays += 1;
      } else if (
        // 判定與人力儀表板共用，兩頁的缺勤日數才能對帳
        isAbsentDay({
          date,
          today,
          isWorkingDay: info.isWorkingDay,
          hasRecord: false,
          fullyOnLeave: effective.fullyOnLeave,
        })
      ) {
        summary.absentDays += 1;
        status = 'absent';
      } else if (effective.fullyOnLeave) {
        status = AttendanceStatus.NORMAL;
      }
    }

    days.push({
      date,
      isWorkingDay: info.isWorkingDay,
      holidayName: info.holidayName,
      clockInAt: record?.clockInAt?.toISOString() ?? null,
      clockOutAt: record?.clockOutAt?.toISOString() ?? null,
      workMinutes: record?.workMinutes ?? null,
      status: record ? status : info.isWorkingDay ? status : AttendanceStatus.NON_WORKING_DAY,
      isCorrected: record?.correctedByRequestId != null,
      leaveTypeCode: primaryLeave?.leaveType.code ?? null,
      leaveMinutes: leaveMinutesToday || null,
      leaveRequestId: primaryLeave?.id ?? null,
      overtimeMinutes: ot ? otMinutes : null,
      overtimeRequestId: ot?.id ?? null,
    });
  }

  return { year, month, summary, days };
}
