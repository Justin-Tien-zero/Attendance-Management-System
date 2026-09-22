import { ErrorCode } from '@ams/shared';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { hashPassword } from '../lib/password';
import {
  adjustAttendance,
  clockIn,
  clockOut,
  recalculateStatus,
} from '../modules/attendance/attendance.service';
import { cookieHeader, createTestApp } from './app-fixture';
import { closeTestPrisma, resetDatabase } from './db';
import { createUser, createWorkSchedule } from './factories';

const { app, prisma } = createTestApp();
const PASSWORD = 'Passw0rd';

const taipei = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00+08:00`);
const MONDAY = '2026-03-02';

async function newEmployee() {
  const schedule = await createWorkSchedule(prisma, { isDefault: true });
  return createUser(prisma, { workScheduleId: schedule.id });
}

async function loginAs(user: { id: string; email: string }) {
  await prisma.user.update({
    where: { id: user.id },
    data: { passwordHash: await hashPassword(PASSWORD) },
  });
  const res = await request(app)
    .post('/api/auth/login')
    .send({ email: user.email, password: PASSWORD });
  return cookieHeader(res.headers);
}

beforeEach(async () => {
  await resetDatabase(prisma);
});

afterAll(async () => {
  await closeTestPrisma();
});

describe('以固定時間驗證判定', () => {
  it('超過緩衝上班判定為遲到', async () => {
    const user = await newEmployee();
    const record = await clockIn(prisma, user.id, null, taipei(MONDAY, '09:15'));
    expect(record.status).toBe('late');
  });

  it('緩衝內上班判定為正常', async () => {
    const user = await newEmployee();
    const record = await clockIn(prisma, user.id, null, taipei(MONDAY, '09:08'));
    expect(record.status).toBe('normal');
  });

  it('提早下班判定為早退並計算工時', async () => {
    const user = await newEmployee();
    await clockIn(prisma, user.id, null, taipei(MONDAY, '09:00'));
    const record = await clockOut(prisma, user.id, null, taipei(MONDAY, '17:00'));
    expect(record.status).toBe('early_leave');
    expect(record.workMinutes).toBe(420);
  });

  it('工作日結束後只有上班打卡重算為缺卡', async () => {
    const user = await newEmployee();
    await clockIn(prisma, user.id, null, taipei(MONDAY, '09:00'));
    const record = await recalculateStatus(prisma, user.id, MONDAY, taipei(MONDAY, '20:00'));
    expect(record?.status).toBe('missing_punch');
  });

  it('假日打卡不判遲到', async () => {
    const user = await newEmployee();
    await prisma.holiday.create({
      data: { date: new Date(MONDAY + 'T00:00:00Z'), name: '假日', type: 'holiday' },
    });
    const record = await clockIn(prisma, user.id, null, taipei(MONDAY, '11:00'));
    expect(record.status).toBe('non_working_day');
  });

  it('跨日班於隔日凌晨下班歸屬前一天的紀錄', async () => {
    const night = await createWorkSchedule(prisma, { startMinute: 22 * 60, endMinute: 6 * 60 });
    const user = await createUser(prisma, { workScheduleId: night.id });

    await clockIn(prisma, user.id, null, taipei(MONDAY, '22:00'));
    const record = await clockOut(prisma, user.id, null, taipei('2026-03-03', '06:00'));

    expect(record.workDate.toISOString().slice(0, 10)).toBe(MONDAY);
    expect(record.status).toBe('normal');
    expect(record.workMinutes).toBe(420);
    expect(await prisma.attendanceRecord.count()).toBe(1);
  });
});

describe('假單核准後的狀態重算', () => {
  it('上午請假核准後，原本判為遲到的紀錄重算為正常', async () => {
    const user = await newEmployee();
    const leaveType = await prisma.leaveType.create({ data: { code: 'annual', isSystem: true } });
    const late = await clockIn(prisma, user.id, null, taipei(MONDAY, '13:05'));
    expect(late.status).toBe('late');

    await prisma.leaveRequest.create({
      data: {
        userId: user.id,
        leaveTypeId: leaveType.id,
        startAt: taipei(MONDAY, '09:00'),
        endAt: taipei(MONDAY, '13:00'),
        totalMinutes: 240,
        reason: '上午看診',
        status: 'approved',
      },
    });

    const recalculated = await recalculateStatus(prisma, user.id, MONDAY, taipei(MONDAY, '14:00'));
    expect(recalculated?.status).toBe('normal');
  });
});

describe('管理者補登與修正', () => {
  it('補登建立紀錄、標記人工調整、重算狀態並留下稽核', async () => {
    const admin = await createUser(prisma, {
      role: 'admin',
      workScheduleId: (await createWorkSchedule(prisma, { isDefault: true })).id,
    });
    const user = await createUser(prisma, { workScheduleId: admin.workScheduleId });

    const record = await adjustAttendance(prisma, admin.id, {
      userId: user.id,
      workDate: MONDAY,
      clockInAt: taipei(MONDAY, '09:30'),
      clockOutAt: taipei(MONDAY, '18:00'),
      reason: '忘記打卡',
    });

    expect(record.isManuallyAdjusted).toBe(true);
    expect(record.status).toBe('late');
    expect(record.workMinutes).toBe(450);

    const log = await prisma.auditLog.findFirstOrThrow({ where: { entityId: record.id } });
    expect(log.action).toBe('attendance_adjusted');
    expect(log.reason).toBe('忘記打卡');
    expect(log.actorId).toBe(admin.id);
  });

  it('修正既有紀錄時稽核含變更前後的值', async () => {
    const admin = await createUser(prisma, {
      role: 'admin',
      workScheduleId: (await createWorkSchedule(prisma, { isDefault: true })).id,
    });
    const user = await createUser(prisma, { workScheduleId: admin.workScheduleId });
    await clockIn(prisma, user.id, null, taipei(MONDAY, '09:30'));

    await adjustAttendance(prisma, admin.id, {
      userId: user.id,
      workDate: MONDAY,
      clockInAt: taipei(MONDAY, '09:00'),
      reason: '系統時間異常',
    });

    const log = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'attendance_adjusted' },
    });
    expect((log.before as { clockInAt: string }).clockInAt).toBe(
      taipei(MONDAY, '09:30').toISOString(),
    );
    expect((log.after as { clockInAt: string }).clockInAt).toBe(
      taipei(MONDAY, '09:00').toISOString(),
    );
  });

  it('未填原因的補登請求被拒', async () => {
    const admin = await createUser(prisma, {
      role: 'admin',
      workScheduleId: (await createWorkSchedule(prisma, { isDefault: true })).id,
    });
    const user = await createUser(prisma, { workScheduleId: admin.workScheduleId });
    const cookies = await loginAs(admin);

    const res = await request(app)
      .post('/api/attendance/adjust')
      .set('Cookie', cookies)
      .send({
        userId: user.id,
        workDate: MONDAY,
        clockInAt: taipei(MONDAY, '09:00').toISOString(),
      });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ErrorCode.VALIDATION_FAILED);
    expect(res.body.error.fields.some((f: { field: string }) => f.field === 'reason')).toBe(true);
  });

  it('一般使用者不可補登', async () => {
    const user = await newEmployee();
    const cookies = await loginAs(user);

    const res = await request(app)
      .post('/api/attendance/adjust')
      .set('Cookie', cookies)
      .send({
        userId: user.id,
        workDate: MONDAY,
        clockInAt: taipei(MONDAY, '09:00').toISOString(),
        reason: '想改自己的',
      });
    expect(res.status).toBe(403);
  });
});
