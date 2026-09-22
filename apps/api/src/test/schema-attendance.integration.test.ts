import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { closeTestPrisma, getTestPrisma, resetDatabase } from './db';
import { createAttendanceRecord, createUser, createWorkSchedule } from './factories';

const prisma = getTestPrisma();

beforeEach(async () => {
  await resetDatabase(prisma);
});

afterAll(async () => {
  await closeTestPrisma();
});

describe('時間基準與出勤資料模型', () => {
  it('同一使用者同一工作日只能有一筆出勤紀錄', async () => {
    const user = await createUser(prisma);
    await createAttendanceRecord(prisma, user.id, '2026-03-02');

    await expect(createAttendanceRecord(prisma, user.id, '2026-03-02')).rejects.toThrow();
  });

  it('不同使用者可在同一日各有一筆紀錄', async () => {
    const a = await createUser(prisma);
    const b = await createUser(prisma);
    await createAttendanceRecord(prisma, a.id, '2026-03-02');
    await createAttendanceRecord(prisma, b.id, '2026-03-02');

    expect(await prisma.attendanceRecord.count()).toBe(2);
  });

  it('同一使用者在不同日各有一筆紀錄', async () => {
    const user = await createUser(prisma);
    await createAttendanceRecord(prisma, user.id, '2026-03-02');
    await createAttendanceRecord(prisma, user.id, '2026-03-03');

    expect(await prisma.attendanceRecord.count()).toBe(2);
  });

  it('出勤紀錄隨使用者刪除而連帶刪除', async () => {
    const user = await createUser(prisma);
    await createAttendanceRecord(prisma, user.id, '2026-03-02');

    await prisma.user.delete({ where: { id: user.id } });
    expect(await prisma.attendanceRecord.count()).toBe(0);
  });

  it('保存來源 IP 與人工調整標記', async () => {
    const user = await createUser(prisma);
    const record = await createAttendanceRecord(prisma, user.id, '2026-03-02', {
      clockInAt: new Date('2026-03-02T01:05:00Z'),
      clockInIp: '2001:db8::8a2e:370:7334',
      workMinutes: 480,
      status: 'late',
      isManuallyAdjusted: true,
    });

    expect(record.clockInIp).toBe('2001:db8::8a2e:370:7334');
    expect(record.isManuallyAdjusted).toBe(true);
    expect(record.workMinutes).toBe(480);
  });

  it('行事曆同一日期只能有一筆設定', async () => {
    await prisma.holiday.create({
      data: { date: new Date('2026-01-01T00:00:00Z'), name: '元旦', type: 'holiday' },
    });

    await expect(
      prisma.holiday.create({
        data: { date: new Date('2026-01-01T00:00:00Z'), name: '重複', type: 'makeup_workday' },
      }),
    ).rejects.toThrow();
  });

  it('班表以分鐘數儲存時刻，並可表示跨日班', async () => {
    const night = await createWorkSchedule(prisma, {
      name: '大夜班',
      startMinute: 22 * 60,
      endMinute: 6 * 60,
      workdays: [1, 2, 3, 4, 5],
    });

    expect(night.startMinute).toBe(1320);
    expect(night.endMinute).toBe(360);
    // 下班分鐘數小於上班分鐘數即代表跨日
    expect(night.endMinute < night.startMinute).toBe(true);
  });

  it('班表的工作日以整數陣列儲存', async () => {
    const schedule = await createWorkSchedule(prisma, { workdays: [1, 3, 5] });
    expect(schedule.workdays).toEqual([1, 3, 5]);
  });

  it('仍有使用者指派的班表不可刪除（Restrict）', async () => {
    const schedule = await createWorkSchedule(prisma);
    await createUser(prisma, { workScheduleId: schedule.id });

    await expect(prisma.workSchedule.delete({ where: { id: schedule.id } })).rejects.toThrow();
  });

  it('工作日期以 date 型別儲存，不受時區換算影響', async () => {
    const user = await createUser(prisma);
    await createAttendanceRecord(prisma, user.id, '2026-03-02');

    const record = await prisma.attendanceRecord.findFirstOrThrow({ where: { userId: user.id } });
    expect(record.workDate.toISOString().slice(0, 10)).toBe('2026-03-02');
  });
});
