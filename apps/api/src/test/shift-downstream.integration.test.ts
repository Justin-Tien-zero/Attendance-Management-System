import { AttendanceStatus, ErrorCode, LeaveUnit, MissingPunchSide } from '@ams/shared';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { clockIn } from '../modules/attendance/attendance.service';
import { createMissingPunchRequest } from '../modules/attendance/missing-punch.service';
import { getScheduleResolver, getWorkingDays } from '../modules/calendar/calendar.service';
import { previewLeave } from '../modules/leave/leave.service';
import { createOvertimeRequest } from '../modules/overtime/overtime.service';
import { buildMonthlyReport } from '../modules/report/monthly.service';
import { createTestApp } from './app-fixture';
import { closeTestPrisma, resetDatabase } from './db';
import { createAttendanceRecord, createShiftAssignment, createWorkSchedule } from './factories';
import { buildLeaveOrg, taipei } from './leave-fixture';

/**
 * 「某日適用的班表」被打卡、請假、加班、補卡與月報共用。
 *
 * 每個領域各以一個調班日驗證：結果必須依調班的班別，而不是基本班表。
 * 直接呼叫服務並注入 now，讓過去的日期也能被測到（API 端的調班只允許今天以後，
 * 這裡以工廠直接寫入調班列）。
 *
 * 基本班表為夾具的預設班表：09:00–18:00、休息 12:00–13:00、週一至週五。
 */

const t = createTestApp();
const { prisma } = t;

// 2026-03-02 為週一
const MON = '2026-03-02';
const TUE = '2026-03-03';
const WED = '2026-03-04';
const SAT = '2026-03-07';

let org: Awaited<ReturnType<typeof buildLeaveOrg>>;
let A: { id: string };
let B: { id: string };
let C: { id: string };

beforeEach(async () => {
  await resetDatabase(prisma);
  org = await buildLeaveOrg(t);
  A = await createWorkSchedule(prisma, {
    code: 'A',
    startMinute: 6 * 60,
    endMinute: 14 * 60,
    breakStartMinute: 0,
    breakEndMinute: 0,
    lateGraceMinutes: 10,
  });
  B = await createWorkSchedule(prisma, {
    code: 'B',
    startMinute: 14 * 60,
    endMinute: 22 * 60,
    breakStartMinute: 0,
    breakEndMinute: 0,
  });
  C = await createWorkSchedule(prisma, {
    code: 'C',
    startMinute: 22 * 60,
    endMinute: 6 * 60,
    breakStartMinute: 0,
    breakEndMinute: 0,
    // 與基本班表不同的工作日設定，用來驗證調班不改變工作日
    workdays: [0, 1, 2, 3, 4, 5, 6],
  });
});

afterAll(async () => {
  await closeTestPrisma();
});

describe('工作日與班別查詢', () => {
  it('調班日回報調班班別的代碼與時刻，並標示為調班', async () => {
    await createShiftAssignment(prisma, org.staff.id, TUE, C.id);
    const days = await getWorkingDays(prisma, org.staff.id, MON, WED);

    expect(days[1]).toMatchObject({
      date: TUE,
      isWorkingDay: true,
      scheduleCode: 'C',
      shiftStartTime: '22:00',
      shiftEndTime: '06:00',
      isAdjusted: true,
      expectedWorkMinutes: 480,
    });
    expect(days[0]).toMatchObject({ isAdjusted: false, shiftStartTime: '09:00' });
    expect(days[2]).toMatchObject({ isAdjusted: false, shiftStartTime: '09:00' });
  });

  it('調班不改變工作日：週六即使被寫入調班仍依基本班表為非工作日', async () => {
    // API 會拒絕在非工作日調班；這裡直接寫入，驗證判定本身不受調班影響
    await createShiftAssignment(prisma, org.staff.id, SAT, C.id);
    const days = await getWorkingDays(prisma, org.staff.id, SAT, SAT);
    expect(days[0]!.isWorkingDay).toBe(false);
  });

  it('逐日解析的查詢次數不隨天數增加，且拒絕區間外的日期', async () => {
    let count = 0;
    const client = prisma.$extends({
      query: {
        $allModels: {
          async $allOperations({ query, args }) {
            count += 1;
            return query(args);
          },
        },
      },
    }) as unknown as typeof prisma;

    await getScheduleResolver(client, org.staff.id, MON, MON);
    const oneDay = count;
    count = 0;
    const resolve = await getScheduleResolver(client, org.staff.id, MON, '2026-04-30');
    expect(count).toBe(oneDay);
    expect(() => resolve('2026-05-01')).toThrow();
  });
});

describe('打卡判定', () => {
  it('調為 A 班（06:00、緩衝 10 分）的日子 06:20 上班打卡為遲到', async () => {
    await createShiftAssignment(prisma, org.staff.id, TUE, A.id);
    const record = await clockIn(prisma, org.staff.id, null, taipei(TUE, '06:20'));
    expect(record.status).toBe(AttendanceStatus.LATE);
  });

  it('對照：同一時刻在基本班表（09:00）的日子不是遲到', async () => {
    const record = await clockIn(prisma, org.staff.id, null, taipei(MON, '06:20'));
    expect(record.status).not.toBe(AttendanceStatus.LATE);
  });
});

describe('請假換算', () => {
  it('調為 C 班的日子請整天假為 22:00 至隔日 06:00、8 小時', async () => {
    await createShiftAssignment(prisma, org.staff.id, TUE, C.id);
    const preview = await previewLeave(prisma, org.staff.id, org.annual.id, {
      unit: LeaveUnit.FULL_DAY,
      startDate: TUE,
    });
    expect(preview.startAt).toBe(taipei(TUE, '22:00').toISOString());
    expect(preview.endAt).toBe(taipei(WED, '06:00').toISOString());
    expect(preview.totalMinutes).toBe(480);
  });

  it('跨多日的整天假逐日以各自的班表換算', async () => {
    await createShiftAssignment(prisma, org.staff.id, TUE, C.id);
    const preview = await previewLeave(prisma, org.staff.id, org.annual.id, {
      unit: LeaveUnit.FULL_DAY,
      startDate: MON,
      endDate: WED,
    });
    // 週一 8 小時、週二 C 班 8 小時、週三 8 小時
    expect(preview.breakdown).toEqual([
      { date: MON, minutes: 480 },
      { date: TUE, minutes: 480 },
      { date: WED, minutes: 480 },
    ]);
  });
});

describe('加班檢核', () => {
  const overtime = (date: string) =>
    createOvertimeRequest(prisma, {
      userId: org.staff.id,
      startAt: taipei(date, '09:00'),
      endAt: taipei(date, '12:00'),
      reason: '支援',
      compensationType: 'payment',
      now: taipei(MON, '08:00'),
    });

  it('對照：基本班表日 09:00–12:00 與班次重疊被拒', async () => {
    await expect(overtime(TUE)).rejects.toMatchObject({
      code: ErrorCode.OVERTIME_OVERLAPS_SCHEDULE,
    });
  });

  it('調為 B 班（14:00–22:00）後同一時段不再與班次重疊', async () => {
    await createShiftAssignment(prisma, org.staff.id, TUE, B.id);
    await expect(overtime(TUE)).resolves.toMatchObject({ userId: org.staff.id });
  });
});

describe('補卡', () => {
  it('套用班表時刻時取調班後的上班時刻', async () => {
    await prisma.systemSettings.update({
      where: { id: 'singleton' },
      data: { missingPunchTimeSource: 'schedule' },
    });
    await createShiftAssignment(prisma, org.staff.id, TUE, A.id);

    const request = await createMissingPunchRequest(prisma, {
      userId: org.staff.id,
      workDate: TUE,
      side: MissingPunchSide.CLOCK_IN,
      reason: '忘記打卡',
      now: taipei(WED, '09:00'),
    });
    expect(request.punchAt.toISOString()).toBe(taipei(TUE, '06:00').toISOString());
  });
});

describe('月報', () => {
  it('調班日依調班的班表判定遲到', async () => {
    await createShiftAssignment(prisma, org.staff.id, TUE, A.id);
    // 06:20 上班：對 A 班遲到 20 分；對基本班表（09:00）則是早到
    await createAttendanceRecord(prisma, org.staff.id, TUE, {
      clockInAt: taipei(TUE, '06:20'),
      clockOutAt: taipei(TUE, '14:00'),
      status: AttendanceStatus.LATE,
    });

    const report = await buildMonthlyReport(
      prisma,
      org.staff.id,
      2026,
      3,
      taipei('2026-04-01', '09:00'),
    );
    expect(report.summary.lateCount).toBe(1);
    expect(report.summary.lateMinutes).toBe(20);
  });
});
