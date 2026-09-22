import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeTestPrisma, getTestPrisma, resetDatabase } from './db';
import { createUser, createWorkSchedule } from './factories';

/**
 * 驗證關鍵查詢確實走索引。
 *
 * 索引只在資料量足夠時才會被查詢規劃器選用，因此先灌入足量資料並 ANALYZE，
 * 再以 EXPLAIN 檢查執行計畫。空表上一律是 Seq Scan，測不出任何東西。
 */

const prisma = getTestPrisma();

const ROWS = 3000;
let approverId: string;
let requesterId: string;

/** 取得查詢的執行計畫文字。 */
async function explain(sql: string, ...args: unknown[]): Promise<string> {
  const rows: Record<string, string>[] = await prisma.$queryRawUnsafe(
    `EXPLAIN (FORMAT TEXT) ${sql}`,
    ...args,
  );
  return rows.map((r) => Object.values(r)[0]).join('\n');
}

beforeAll(async () => {
  await resetDatabase(prisma);

  const schedule = await createWorkSchedule(prisma, { isDefault: true });
  const approver = await createUser(prisma, { workScheduleId: schedule.id });
  const requester = await createUser(prisma, { workScheduleId: schedule.id });
  approverId = approver.id;
  requesterId = requester.id;

  const leaveType = await prisma.leaveType.create({ data: { code: 'annual', isSystem: true } });

  // 簽核關卡：多數為已完成，少數為待簽，模擬真實分布
  await prisma.approvalStep.createMany({
    data: Array.from({ length: ROWS }, (_, i) => ({
      requestType: 'leave',
      requestId: crypto.randomUUID(),
      stepOrder: 1,
      approverId,
      status: i % 50 === 0 ? 'pending' : 'approved',
    })),
  });

  // 假單：分散在一年之中
  await prisma.leaveRequest.createMany({
    data: Array.from({ length: ROWS }, (_, i) => {
      const start = new Date(Date.UTC(2026, 0, 1) + i * 3_600_000);
      return {
        userId: requesterId,
        leaveTypeId: leaveType.id,
        startAt: start,
        endAt: new Date(start.getTime() + 3_600_000),
        totalMinutes: 60,
        reason: '壓力測試資料',
        status: i % 10 === 0 ? 'pending' : 'approved',
      };
    }),
  });

  // 出勤紀錄：連續日期
  await prisma.attendanceRecord.createMany({
    data: Array.from({ length: ROWS }, (_, i) => ({
      userId: requesterId,
      workDate: new Date(Date.UTC(2020, 0, 1) + i * 86_400_000),
      status: 'normal',
      workMinutes: 480,
    })),
  });

  // 讓查詢規劃器取得最新統計資訊
  await prisma.$executeRawUnsafe('ANALYZE approval_steps, leave_requests, attendance_records');
}, 120_000);

afterAll(async () => {
  await closeTestPrisma();
});

describe('查詢索引', () => {
  it('待簽核清單查詢使用 (approver_id, status) 索引', async () => {
    const plan = await explain(
      `SELECT * FROM approval_steps WHERE approver_id = $1::uuid AND status = 'pending'`,
      approverId,
    );
    expect(plan).toMatch(/Index Scan|Bitmap Index Scan/);
    expect(plan).toContain('approval_steps_approver_id_status_idx');
    expect(plan).not.toMatch(/Seq Scan on approval_steps/);
  });

  it('假單的期間查詢使用 (user_id, start_at, end_at) 索引', async () => {
    const plan = await explain(
      `SELECT * FROM leave_requests
       WHERE user_id = $1::uuid AND start_at <= $2::timestamptz AND end_at >= $3::timestamptz`,
      requesterId,
      new Date('2026-02-01T00:00:00Z'),
      new Date('2026-01-31T00:00:00Z'),
    );
    expect(plan).toMatch(/Index Scan|Bitmap Index Scan/);
    expect(plan).toContain('leave_requests_user_id_start_at_end_at_idx');
  });

  it('依狀態與期間查詢代理簽核範圍時使用索引', async () => {
    const plan = await explain(
      `SELECT * FROM leave_requests
       WHERE status = 'approved' AND start_at <= $1::timestamptz AND end_at >= $2::timestamptz`,
      new Date('2026-02-01T00:00:00Z'),
      new Date('2026-01-31T00:00:00Z'),
    );
    expect(plan).toMatch(/Index Scan|Bitmap Index Scan/);
    expect(plan).toContain('leave_requests_status_start_at_end_at_idx');
  });

  it('出勤的日期區間查詢使用 (user_id, work_date) 唯一索引', async () => {
    const plan = await explain(
      `SELECT * FROM attendance_records
       WHERE user_id = $1::uuid AND work_date BETWEEN $2::date AND $3::date`,
      requesterId,
      new Date('2021-03-01'),
      new Date('2021-03-31'),
    );
    expect(plan).toMatch(/Index Scan|Bitmap Index Scan/);
    expect(plan).not.toMatch(/Seq Scan on attendance_records/);
  });

  it('單一使用者單日的出勤查詢走唯一索引', async () => {
    const plan = await explain(
      `SELECT * FROM attendance_records WHERE user_id = $1::uuid AND work_date = $2::date`,
      requesterId,
      new Date('2021-03-15'),
    );
    expect(plan).toContain('attendance_records_user_id_work_date_key');
  });
});
