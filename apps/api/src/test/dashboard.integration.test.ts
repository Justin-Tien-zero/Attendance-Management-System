import { ErrorCode, Gender, UNASSIGNED_GROUP_KEY } from '@ams/shared';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { loadDashboardData, resolvePeriod } from '../modules/dashboard/dashboard.service';
import { toBusinessDate } from '../lib/datetime';
import { hashPassword } from '../lib/password';
import { cookieHeader, createTestApp } from './app-fixture';
import { closeTestPrisma, resetDatabase } from './db';
import {
  createAttendanceRecord,
  createDepartment,
  createShiftAssignment,
  createUser,
  createWorkSchedule,
} from './factories';

/**
 * 人力與出勤儀表板。
 *
 * 期間一律取過去的日期，避免「今日」推進造成測試隨時間飄移；
 * 2026-03 是固定的歷史月份，所有應出勤日都已過去。
 */

const { app, prisma } = createTestApp();
const PASSWORD = 'Passw0rd';

// 2026-03-02 至 2026-03-06 為週一至週五，共 5 個工作日
const FROM = '2026-03-02';
const TO = '2026-03-06';
const WORKDAYS = 5;

async function login(email: string) {
  const res = await request(app).post('/api/auth/login').send({ email, password: PASSWORD });
  return cookieHeader(res.headers);
}

async function makeUser(
  overrides: Parameters<typeof createUser>[1] = {},
): Promise<{ id: string; email: string }> {
  const user = await createUser(prisma, overrides);
  await prisma.user.update({
    where: { id: user.id },
    data: { passwordHash: await hashPassword(PASSWORD) },
  });
  return user;
}

beforeEach(async () => {
  await resetDatabase(prisma);
});

afterAll(async () => {
  await closeTestPrisma();
});

describe('可視範圍', () => {
  it('管理者看得到全公司', async () => {
    const schedule = await createWorkSchedule(prisma, { isDefault: true, code: 'G' });
    const admin = await makeUser({ role: 'admin', workScheduleId: schedule.id });
    await createUser(prisma, { workScheduleId: schedule.id });
    await createUser(prisma, { workScheduleId: schedule.id });

    const res = await request(app)
      .get('/api/dashboard/workforce')
      .query({ from: FROM, to: TO })
      .set('Cookie', await login(admin.email));

    expect(res.status).toBe(200);
    expect(res.body.summary.totalEmployees).toBe(3);
  });

  it('主管只看得到自己的管理鏈', async () => {
    const schedule = await createWorkSchedule(prisma, { isDefault: true, code: 'G' });
    const manager = await makeUser({ workScheduleId: schedule.id });
    await createUser(prisma, { workScheduleId: schedule.id, managerId: manager.id });
    // 管理鏈以外的人不該被計入
    await createUser(prisma, { workScheduleId: schedule.id });
    await createUser(prisma, { workScheduleId: schedule.id });

    const res = await request(app)
      .get('/api/dashboard/workforce')
      .query({ from: FROM, to: TO })
      .set('Cookie', await login(manager.email));

    expect(res.status).toBe(200);
    // 自己 + 一名下屬
    expect(res.body.summary.totalEmployees).toBe(2);
  });

  it('既非管理者也無下屬者被拒絕', async () => {
    const schedule = await createWorkSchedule(prisma, { isDefault: true, code: 'G' });
    const employee = await makeUser({ workScheduleId: schedule.id });

    const res = await request(app)
      .get('/api/dashboard/workforce')
      .query({ from: FROM, to: TO })
      .set('Cookie', await login(employee.email));

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe(ErrorCode.FORBIDDEN);
  });

  it('三個端點的使用者母體一致', async () => {
    const schedule = await createWorkSchedule(prisma, { isDefault: true, code: 'G' });
    const manager = await makeUser({ workScheduleId: schedule.id });
    await createUser(prisma, { workScheduleId: schedule.id, managerId: manager.id });
    await createUser(prisma, { workScheduleId: schedule.id });

    const cookies = await login(manager.email);
    const q = { from: FROM, to: TO };

    const [workforce, attendance, daily] = await Promise.all([
      request(app).get('/api/dashboard/workforce').query(q).set('Cookie', cookies),
      request(app).get('/api/dashboard/attendance').query(q).set('Cookie', cookies),
      request(app).get('/api/dashboard/attendance/daily').query(q).set('Cookie', cookies),
    ]);

    expect(workforce.body.summary.totalEmployees).toBe(2);
    expect(attendance.body.overall.headcount).toBe(2);
    expect(daily.body.rows[0].expectedHeadcount).toBe(2);
  });
});

describe('人力指標', () => {
  async function org() {
    const schedule = await createWorkSchedule(prisma, { isDefault: true, code: 'G' });
    const admin = await makeUser({
      role: 'admin',
      workScheduleId: schedule.id,
      hireDate: new Date('2024-01-01'),
    });
    return { schedule, admin, cookies: await login(admin.email) };
  }

  it('離職率以期初與期末的平均為分母', async () => {
    const { schedule, cookies } = await org();
    // 期初 3 人（admin + 2），其中 1 人於期間內離職 → 期末 2 人
    await createUser(prisma, { workScheduleId: schedule.id, hireDate: new Date('2024-01-01') });
    await createUser(prisma, {
      workScheduleId: schedule.id,
      hireDate: new Date('2024-01-01'),
      status: 'resigned',
      terminationDate: new Date('2026-03-04'),
    });

    const res = await request(app)
      .get('/api/dashboard/workforce')
      .query({ from: FROM, to: TO })
      .set('Cookie', cookies);

    expect(res.body.summary.headcountAtStart).toBe(3);
    expect(res.body.summary.totalEmployees).toBe(2);
    expect(res.body.summary.employeesLeft).toBe(1);
    // 1 ÷ ((3 + 2) ÷ 2) × 100 = 40
    expect(res.body.summary.attritionRate).toBe(40);
  });

  it('離職日落在期間外者不計入', async () => {
    const { schedule, cookies } = await org();
    await createUser(prisma, {
      workScheduleId: schedule.id,
      hireDate: new Date('2024-01-01'),
      status: 'resigned',
      terminationDate: new Date('2026-01-15'),
    });

    const res = await request(app)
      .get('/api/dashboard/workforce')
      .query({ from: FROM, to: TO })
      .set('Cookie', cookies);

    expect(res.body.summary.employeesLeft).toBe(0);
    // 期初與期末都不含他
    expect(res.body.summary.headcountAtStart).toBe(1);
    expect(res.body.summary.totalEmployees).toBe(1);
  });

  it('沒有離職日的離職者不計入離職人數', async () => {
    const { schedule, cookies } = await org();
    await createUser(prisma, {
      workScheduleId: schedule.id,
      hireDate: new Date('2024-01-01'),
      status: 'resigned',
      terminationDate: null,
    });

    const res = await request(app)
      .get('/api/dashboard/workforce')
      .query({ from: FROM, to: TO })
      .set('Cookie', cookies);

    expect(res.body.summary.employeesLeft).toBe(0);
  });

  it('到職日落在期間中間者只計入期末', async () => {
    const { schedule, cookies } = await org();
    await createUser(prisma, { workScheduleId: schedule.id, hireDate: new Date('2026-03-04') });

    const res = await request(app)
      .get('/api/dashboard/workforce')
      .query({ from: FROM, to: TO })
      .set('Cookie', cookies);

    expect(res.body.summary.headcountAtStart).toBe(1);
    expect(res.body.summary.totalEmployees).toBe(2);
  });

  it('平均年資只計入期末仍在職者', async () => {
    const { schedule, cookies } = await org();
    await createUser(prisma, {
      workScheduleId: schedule.id,
      hireDate: new Date('2010-01-01'),
      status: 'resigned',
      terminationDate: new Date('2026-03-03'),
    });

    const res = await request(app)
      .get('/api/dashboard/workforce')
      .query({ from: FROM, to: TO })
      .set('Cookie', cookies);

    // 只剩 2024-01-01 到職的 admin，約 26 個月；若誤計入 2010 年到職者會暴增
    expect(res.body.summary.avgTenureMonths).toBeGreaterThan(20);
    expect(res.body.summary.avgTenureMonths).toBeLessThan(35);
  });
});

describe('人數趨勢與組成', () => {
  async function org() {
    const schedule = await createWorkSchedule(prisma, { isDefault: true, code: 'G' });
    const admin = await makeUser({
      role: 'admin',
      workScheduleId: schedule.id,
      hireDate: new Date('2024-01-01'),
      gender: Gender.MALE,
    });
    return { schedule, admin, cookies: await login(admin.email) };
  }

  it('依月彙總時每點為該月月底的在職人數', async () => {
    const { schedule, cookies } = await org();
    await createUser(prisma, { workScheduleId: schedule.id, hireDate: new Date('2026-02-10') });

    const res = await request(app)
      .get('/api/dashboard/workforce')
      .query({ from: '2026-01-01', to: '2026-03-31', interval: 'month' })
      .set('Cookie', cookies);

    expect(res.body.headcountTrend.map((p: { label: string }) => p.label)).toEqual([
      '2026-01',
      '2026-02',
      '2026-03',
    ]);
    expect(res.body.headcountTrend.map((p: { headcount: number }) => p.headcount)).toEqual([
      1, 2, 2,
    ]);
  });

  it('期間結束於月中時最後一點取結束日', async () => {
    const { cookies } = await org();

    const res = await request(app)
      .get('/api/dashboard/workforce')
      .query({ from: '2026-01-01', to: '2026-03-15', interval: 'month' })
      .set('Cookie', cookies);

    const last = res.body.headcountTrend.at(-1);
    expect(last.asOf).toBe('2026-03-15');
  });

  it('依年彙總', async () => {
    const { cookies } = await org();

    const res = await request(app)
      .get('/api/dashboard/workforce')
      .query({ from: '2026-01-01', to: '2026-06-30', interval: 'year' })
      .set('Cookie', cookies);

    expect(res.body.headcountTrend).toHaveLength(1);
    expect(res.body.headcountTrend[0].label).toBe('2026');
    expect(res.body.headcountTrend[0].asOf).toBe('2026-06-30');
  });

  it('性別組成含未揭露一項，百分比加總為 100', async () => {
    const { schedule, cookies } = await org();
    await createUser(prisma, { workScheduleId: schedule.id, gender: Gender.FEMALE });
    await createUser(prisma, { workScheduleId: schedule.id, gender: Gender.UNDISCLOSED });
    await createUser(prisma, { workScheduleId: schedule.id, gender: Gender.UNDISCLOSED });

    const res = await request(app)
      .get('/api/dashboard/workforce')
      .query({ from: FROM, to: TO })
      .set('Cookie', cookies);

    const slices = res.body.genderComposition as {
      key: string;
      count: number;
      percentage: number;
    }[];
    expect(slices.find((s) => s.key === Gender.UNDISCLOSED)?.count).toBe(2);
    expect(slices.find((s) => s.key === Gender.MALE)?.count).toBe(1);
    expect(slices.reduce((sum, s) => sum + s.percentage, 0)).toBe(100);
  });

  it('未指派部門者自成一項，不自母體剔除', async () => {
    const { schedule, cookies } = await org();
    const dept = await createDepartment(prisma, { name: '研發部' });
    await createUser(prisma, { workScheduleId: schedule.id, departmentId: dept.id });

    const res = await request(app)
      .get('/api/dashboard/workforce')
      .query({ from: FROM, to: TO })
      .set('Cookie', cookies);

    const slices = res.body.departmentComposition as { key: string; count: number }[];
    expect(slices.find((s) => s.key === UNASSIGNED_GROUP_KEY)?.count).toBe(1);
    expect(slices.find((s) => s.key === dept.id)?.count).toBe(1);
    expect(slices.reduce((sum, s) => sum + s.count, 0)).toBe(2);
  });
});

describe('出勤率', () => {
  async function org() {
    const schedule = await createWorkSchedule(prisma, { isDefault: true, code: 'G' });
    const admin = await makeUser({
      role: 'admin',
      workScheduleId: schedule.id,
      hireDate: new Date('2024-01-01'),
    });
    return { schedule, admin, cookies: await login(admin.email) };
  }

  it('全勤為 100%', async () => {
    const { admin, cookies } = await org();
    for (const d of ['2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06']) {
      await createAttendanceRecord(prisma, admin.id, d, {
        clockInAt: new Date(d + 'T01:00:00Z'),
      });
    }

    const res = await request(app)
      .get('/api/dashboard/attendance')
      .query({ from: FROM, to: TO })
      .set('Cookie', cookies);

    expect(res.body.overall.expectedDays).toBe(WORKDAYS);
    expect(res.body.overall.absentDays).toBe(0);
    expect(res.body.overall.rate).toBe(100);
  });

  it('曠職降低出勤率', async () => {
    const { admin, cookies } = await org();
    // 五個工作日只打了四天卡
    for (const d of ['2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05']) {
      await createAttendanceRecord(prisma, admin.id, d, {
        clockInAt: new Date(d + 'T01:00:00Z'),
      });
    }

    const res = await request(app)
      .get('/api/dashboard/attendance')
      .query({ from: FROM, to: TO })
      .set('Cookie', cookies);

    expect(res.body.overall.absentDays).toBe(1);
    expect(res.body.overall.rate).toBe(80);
  });

  it('非工作日不計入分母', async () => {
    const { cookies } = await org();

    // 2026-03-02 至 2026-03-08 含週末兩天，應出勤仍為 5 日
    const res = await request(app)
      .get('/api/dashboard/attendance')
      .query({ from: '2026-03-02', to: '2026-03-08' })
      .set('Cookie', cookies);

    expect(res.body.overall.expectedDays).toBe(WORKDAYS);
  });

  it('到職前的日期不計入該使用者的應出勤日', async () => {
    const { schedule, cookies } = await org();
    await createUser(prisma, { workScheduleId: schedule.id, hireDate: new Date('2026-03-05') });

    const res = await request(app)
      .get('/api/dashboard/attendance')
      .query({ from: FROM, to: TO })
      .set('Cookie', cookies);

    // admin 五日 + 新人兩日（03-05、03-06）
    expect(res.body.overall.expectedDays).toBe(WORKDAYS + 2);
  });

  it('依部門與依班別各自分組', async () => {
    const { schedule, cookies } = await org();
    const dept = await createDepartment(prisma, { name: '研發部' });
    const nightShift = await createWorkSchedule(prisma, { code: 'C', name: 'C班' });
    await createUser(prisma, {
      workScheduleId: nightShift.id,
      departmentId: dept.id,
      hireDate: new Date('2024-01-01'),
    });

    const res = await request(app)
      .get('/api/dashboard/attendance')
      .query({ from: FROM, to: TO })
      .set('Cookie', cookies);

    const shiftKeys = res.body.byShift.map((g: { key: string }) => g.key).sort();
    expect(shiftKeys).toEqual(['C', 'G']);

    const deptKeys = res.body.byDepartment.map((g: { key: string }) => g.key);
    expect(deptKeys).toContain(dept.id);
    expect(deptKeys).toContain(UNASSIGNED_GROUP_KEY);
    void schedule;
  });

  it('沒有代碼的班表歸入未指派', async () => {
    const { cookies } = await org();
    const noCode = await createWorkSchedule(prisma, { code: null, name: '臨時班' });
    await createUser(prisma, { workScheduleId: noCode.id, hireDate: new Date('2024-01-01') });

    const res = await request(app)
      .get('/api/dashboard/attendance')
      .query({ from: FROM, to: TO })
      .set('Cookie', cookies);

    const unassigned = res.body.byShift.find(
      (g: { key: string }) => g.key === UNASSIGNED_GROUP_KEY,
    );
    expect(unassigned.headcount).toBe(1);
    expect(unassigned.expectedDays).toBe(WORKDAYS);
  });

  it('期間跨越今日時，出勤只統計到今日', async () => {
    const { cookies } = await org();
    // 「今天」必須以 Asia/Taipei 的業務日期取得。用 toISOString() 取的是 UTC 日期，
    // 在 Taipei 的 00:00–08:00 之間會比伺服器算出的業務日期早一天，測試就會無故失敗
    const today = toBusinessDate(new Date());
    // 結束日取一個月後，確保落在未來但仍在 366 天上限內
    const future = toBusinessDate(new Date(Date.now() + 30 * 86_400_000));

    const res = await request(app)
      .get('/api/dashboard/attendance')
      .query({ from: today, to: future })
      .set('Cookie', cookies);

    expect(res.status).toBe(200);
    // 未來的工作日不會被判定為缺勤，計入分母會讓出勤率被灌水
    expect(res.body.period.to).toBe(future);
    expect(res.body.period.attendanceThrough).toBe(today);
  });

  it('期間超過上限時回傳含天數的專屬錯誤代碼', async () => {
    const { cookies } = await org();

    const res = await request(app)
      .get('/api/dashboard/attendance')
      .query({ from: '2026-03-02', to: '2027-12-31' })
      .set('Cookie', cookies);

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ErrorCode.DATE_RANGE_TOO_LONG);
    expect(res.body.error.params.maxDays).toBe(366);
    expect(res.body.error.params.days).toBeGreaterThan(366);
  });

  /*
   * 兩個端點的上限不同，而且必須不同：
   * 出勤走「使用者數 × 天數」的逐日矩陣，人力只在數個檢查點上各算一次人數，
   * 也不載入出勤紀錄。把兩者綁成同一個上限，人數趨勢就畫不出近 5 年。
   */
  it('人力指標的期間上限放寬到足以涵蓋近 5 年，出勤仍受原上限約束', async () => {
    const { cookies } = await org();
    const fiveYears = { from: '2022-01-01', to: '2026-10-01' };

    const workforce = await request(app)
      .get('/api/dashboard/workforce')
      .query({ ...fiveYears, interval: 'year' })
      .set('Cookie', cookies);
    expect(workforce.status).toBe(200);
    expect(workforce.body.headcountTrend).toHaveLength(5);
    expect(workforce.body.headcountTrend.at(-1).asOf).toBe('2026-10-01');

    const attendance = await request(app)
      .get('/api/dashboard/attendance')
      .query(fiveYears)
      .set('Cookie', cookies);
    expect(attendance.status).toBe(400);
    expect(attendance.body.error.code).toBe(ErrorCode.DATE_RANGE_TOO_LONG);
    expect(attendance.body.error.params.maxDays).toBe(366);
  });
});

describe('每日明細', () => {
  async function org() {
    const schedule = await createWorkSchedule(prisma, { isDefault: true, code: 'G' });
    const admin = await makeUser({
      role: 'admin',
      workScheduleId: schedule.id,
      hireDate: new Date('2024-01-01'),
    });
    return { schedule, admin, cookies: await login(admin.email) };
  }

  it('逐日列出人數與出勤率', async () => {
    const { admin, cookies } = await org();
    await createAttendanceRecord(prisma, admin.id, '2026-03-02', {
      clockInAt: new Date('2026-03-02T01:00:00Z'),
    });

    const res = await request(app)
      .get('/api/dashboard/attendance/daily')
      .query({ from: FROM, to: TO })
      .set('Cookie', cookies);

    expect(res.body.rows).toHaveLength(WORKDAYS);
    expect(res.body.rows[0]).toMatchObject({
      date: '2026-03-02',
      expectedHeadcount: 1,
      attendedHeadcount: 1,
      absentHeadcount: 0,
      rate: 100,
    });
    expect(res.body.rows[1]).toMatchObject({ attendedHeadcount: 0, rate: 0 });
  });

  it('明細加總與上層出勤率一致', async () => {
    const { schedule, admin, cookies } = await org();
    await createUser(prisma, { workScheduleId: schedule.id, hireDate: new Date('2024-01-01') });
    await createAttendanceRecord(prisma, admin.id, '2026-03-02', {
      clockInAt: new Date('2026-03-02T01:00:00Z'),
    });

    const [summary, daily] = await Promise.all([
      request(app)
        .get('/api/dashboard/attendance')
        .query({ from: FROM, to: TO })
        .set('Cookie', cookies),
      request(app)
        .get('/api/dashboard/attendance/daily')
        .query({ from: FROM, to: TO })
        .set('Cookie', cookies),
    ]);

    expect(daily.body.totals.expectedDays).toBe(summary.body.overall.expectedDays);
    expect(daily.body.totals.attendedDays).toBe(summary.body.overall.attendedDays);
    expect(daily.body.totals.rate).toBe(summary.body.overall.rate);
  });

  it('可指定單一部門', async () => {
    const { schedule, cookies } = await org();
    const dept = await createDepartment(prisma, { name: '研發部' });
    await createUser(prisma, {
      workScheduleId: schedule.id,
      departmentId: dept.id,
      hireDate: new Date('2024-01-01'),
    });

    const res = await request(app)
      .get('/api/dashboard/attendance/daily')
      .query({ from: FROM, to: TO, dimension: 'department', departmentId: dept.id })
      .set('Cookie', cookies);

    expect(res.body.groupKey).toBe(dept.id);
    // 只剩該部門的一人，admin 未指派部門因此被排除
    expect(
      res.body.rows.every((r: { expectedHeadcount: number }) => r.expectedHeadcount === 1),
    ).toBe(true);
  });

  it('可切換為班別維度並指定單一班別', async () => {
    const { cookies } = await org();
    const nightShift = await createWorkSchedule(prisma, { code: 'C', name: 'C班' });
    await createUser(prisma, {
      workScheduleId: nightShift.id,
      hireDate: new Date('2024-01-01'),
    });

    const res = await request(app)
      .get('/api/dashboard/attendance/daily')
      .query({ from: FROM, to: TO, dimension: 'shift', scheduleCode: 'C' })
      .set('Cookie', cookies);

    expect(res.body.dimension).toBe('shift');
    expect(res.body.groupKey).toBe('C');
    expect(res.body.totals.expectedDays).toBe(WORKDAYS);
  });
});

describe('期間參數', () => {
  async function adminCookies() {
    const schedule = await createWorkSchedule(prisma, { isDefault: true, code: 'G' });
    const admin = await makeUser({ role: 'admin', workScheduleId: schedule.id });
    await createUser(prisma, { workScheduleId: schedule.id, managerId: admin.id });
    return login(admin.email);
  }

  it('未指定期間時預設為當月', async () => {
    const cookies = await adminCookies();

    const res = await request(app).get('/api/dashboard/workforce').set('Cookie', cookies);

    expect(res.status).toBe(200);
    const today = new Date().toISOString().slice(0, 7);
    expect(res.body.period.from).toBe(today + '-01');
    expect(res.body.period.to.startsWith(today)).toBe(true);
  });

  it('結束日早於起始日被拒絕', async () => {
    const cookies = await adminCookies();

    const res = await request(app)
      .get('/api/dashboard/workforce')
      .query({ from: '2026-03-31', to: '2026-03-01' })
      .set('Cookie', cookies);

    expect(res.status).toBe(400);
  });

  it('人力指標仍有上限，只是放寬到足以涵蓋近 5 年', async () => {
    const cookies = await adminCookies();

    // 一年半：出勤會被擋，人力指標現在合法接受（人數趨勢需要跨年的區間）
    const withinWorkforceCap = await request(app)
      .get('/api/dashboard/workforce')
      .query({ from: '2025-01-01', to: '2026-06-30' })
      .set('Cookie', cookies);
    expect(withinWorkforceCap.status).toBe(200);

    // 放寬不等於沒有上限
    const beyond = await request(app)
      .get('/api/dashboard/workforce')
      .query({ from: '2015-01-01', to: '2026-06-30' })
      .set('Cookie', cookies);
    expect(beyond.status).toBe(400);
    expect(beyond.body.error.code).toBe(ErrorCode.DATE_RANGE_TOO_LONG);
    expect(beyond.body.error.params.maxDays).toBe(1900);
  });

  it('回應含出勤統計的實際結束日', async () => {
    const cookies = await adminCookies();

    const res = await request(app)
      .get('/api/dashboard/attendance')
      .query({ from: FROM, to: TO })
      .set('Cookie', cookies);

    // 期間已完全過去，因此截止日即期間結束日
    expect(res.body.period.attendanceThrough).toBe(TO);
  });
});

describe('查詢次數', () => {
  /** 以 client extension 攔截所有操作來計數，涵蓋 findMany 與底層查詢。 */
  function countingClient() {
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
    });
    return { client, reads: () => count };
  }

  it('載入資料的查詢次數不隨使用者數增加', async () => {
    const schedule = await createWorkSchedule(prisma, { isDefault: true, code: 'G' });
    const admin = await createUser(prisma, { role: 'admin', workScheduleId: schedule.id });
    const actor = { userId: admin.id, role: 'admin' as const };
    const period = resolvePeriod(FROM, TO);

    const small = countingClient();
    await loadDashboardData(small.client as unknown as typeof prisma, actor, period);
    const baseline = small.reads();

    // 使用者數增加二十倍
    for (let i = 0; i < 20; i += 1) {
      await createUser(prisma, { workScheduleId: schedule.id });
    }

    const large = countingClient();
    await loadDashboardData(large.client as unknown as typeof prisma, actor, period);

    expect(large.reads()).toBe(baseline);
    // 使用者、班表、行事曆、出勤紀錄、假單、調班各一次
    expect(baseline).toBe(6);
  });
});

describe('依實際班別統計（調班）', () => {
  async function org() {
    const g = await createWorkSchedule(prisma, { isDefault: true, code: 'G', name: 'G班' });
    const c = await createWorkSchedule(prisma, {
      code: 'C',
      name: 'C班',
      startMinute: 22 * 60,
      endMinute: 6 * 60,
      breakStartMinute: 0,
      breakEndMinute: 0,
    });
    const admin = await makeUser({
      role: 'admin',
      workScheduleId: g.id,
      hireDate: new Date('2024-01-01'),
    });
    const employee = await createUser(prisma, {
      workScheduleId: g.id,
      hireDate: new Date('2024-01-01'),
    });
    return { g, c, admin, employee, cookies: await login(admin.email) };
  }

  it('調班日歸入調班的班別，分母加總等於整體、人數加總可大於整體', async () => {
    const { c, employee, cookies } = await org();
    // 基本班表為 G 班的員工，三天被調為 C 班
    for (const d of ['2026-03-03', '2026-03-04', '2026-03-05']) {
      await createShiftAssignment(prisma, employee.id, d, c.id);
    }

    const res = await request(app)
      .get('/api/dashboard/attendance')
      .query({ from: FROM, to: TO })
      .set('Cookie', cookies);

    type Group = { key: string; expectedDays: number; absentDays: number; headcount: number };
    const byShift = res.body.byShift as Group[];
    const gGroup = byShift.find((g) => g.key === 'G')!;
    const cGroup = byShift.find((g) => g.key === 'C')!;

    // admin 五日 + 員工未調班的兩日
    expect(gGroup.expectedDays).toBe(WORKDAYS + 2);
    expect(cGroup.expectedDays).toBe(3);
    expect(gGroup.expectedDays + cGroup.expectedDays).toBe(res.body.overall.expectedDays);
    expect(gGroup.absentDays + cGroup.absentDays).toBe(res.body.overall.absentDays);

    // 員工同時計入 G 班與 C 班
    expect(gGroup.headcount).toBe(2);
    expect(cGroup.headcount).toBe(1);
    expect(gGroup.headcount + cGroup.headcount).toBeGreaterThan(res.body.overall.headcount);
  });

  it('指定單一班別的每日明細只統計當日上該班的人', async () => {
    const { c, employee, cookies } = await org();
    await createShiftAssignment(prisma, employee.id, '2026-03-03', c.id);

    const rowsOf = async (scheduleCode: string) => {
      const res = await request(app)
        .get('/api/dashboard/attendance/daily')
        .query({ from: FROM, to: TO, dimension: 'shift', scheduleCode })
        .set('Cookie', cookies);
      return new Map(
        (res.body.rows as { date: string; expectedHeadcount: number }[]).map((r) => [
          r.date,
          r.expectedHeadcount,
        ]),
      );
    };

    const cRows = await rowsOf('C');
    expect(cRows.get('2026-03-03')).toBe(1);
    expect(cRows.get('2026-03-02') ?? 0).toBe(0);

    const gRows = await rowsOf('G');
    expect(gRows.get('2026-03-03')).toBe(1);
    expect(gRows.get('2026-03-02')).toBe(2);
  });

  it('月報與儀表板對調班日的曠職判定一致', async () => {
    const { c, cookies } = await org();
    const dept = await createDepartment(prisma, { name: '生產一課' });
    const g = await prisma.workSchedule.findFirstOrThrow({ where: { code: 'G' } });
    const worker = await createUser(prisma, {
      workScheduleId: g.id,
      departmentId: dept.id,
      hireDate: new Date('2024-01-01'),
    });
    // 03-04 被調為 C 班且未打卡；其餘工作日皆正常打卡
    await createShiftAssignment(prisma, worker.id, '2026-03-04', c.id);
    for (const d of ['2026-03-02', '2026-03-03', '2026-03-05', '2026-03-06']) {
      await createAttendanceRecord(prisma, worker.id, d, { clockInAt: new Date(d + 'T01:00:00Z') });
    }

    const [dash, report] = await Promise.all([
      request(app)
        .get('/api/dashboard/attendance/daily')
        .query({ from: FROM, to: TO, dimension: 'department', departmentId: dept.id })
        .set('Cookie', cookies),
      request(app)
        .get('/api/reports/monthly')
        .query({ userId: worker.id, year: 2026, month: 3 })
        .set('Cookie', cookies),
    ]);

    const reportDays = (report.body.days as { date: string; status: string }[]).filter(
      (d) => d.date >= FROM && d.date <= TO,
    );
    const reportAbsent = reportDays.filter((d) => d.status === 'absent').map((d) => d.date);
    expect(reportAbsent).toEqual(['2026-03-04']);
    expect(dash.body.totals.absentDays).toBe(reportAbsent.length);
    expect(dash.body.totals.expectedDays).toBe(WORKDAYS);
  });

  it('今天調班後重新查詢，今天的應出勤日立即移到新班別', async () => {
    // 一週七天都上班，讓測試不受今天是星期幾影響
    const everyDay = [0, 1, 2, 3, 4, 5, 6];
    const g = await createWorkSchedule(prisma, { isDefault: true, code: 'G', workdays: everyDay });
    const b = await createWorkSchedule(prisma, {
      code: 'B',
      startMinute: 14 * 60,
      endMinute: 22 * 60,
      breakStartMinute: 0,
      breakEndMinute: 0,
      workdays: everyDay,
    });
    const admin = await makeUser({ role: 'admin', workScheduleId: g.id });
    const employee = await createUser(prisma, { workScheduleId: g.id });
    const cookies = await login(admin.email);
    const today = toBusinessDate(new Date());

    const query = async () => {
      const res = await request(app)
        .get('/api/dashboard/attendance')
        .query({ from: today, to: today })
        .set('Cookie', cookies);
      return res.body as {
        overall: { expectedDays: number; rate: number | null };
        byShift: { key: string; expectedDays: number }[];
      };
    };

    const before = await query();
    expect(before.byShift.find((s) => s.key === 'G')?.expectedDays).toBe(2);

    const assign = await request(app)
      .put('/api/shifts/assignments')
      .set('Cookie', cookies)
      .send({ items: [{ userId: employee.id, date: today, workScheduleId: b.id }] });
    expect(assign.status).toBe(200);

    const after = await query();
    expect(after.byShift.find((s) => s.key === 'G')?.expectedDays).toBe(1);
    expect(after.byShift.find((s) => s.key === 'B')?.expectedDays).toBe(1);
    expect(after.overall.expectedDays).toBe(before.overall.expectedDays);
    expect(after.overall.rate).toBe(before.overall.rate);
  });
});
