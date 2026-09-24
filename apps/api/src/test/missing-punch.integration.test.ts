import { ErrorCode, MissingPunchSide, MissingPunchTimeSource, RequestType } from '@ams/shared';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from './app-fixture';
import { closeTestPrisma, resetDatabase } from './db';
import { buildLeaveOrg, taipei } from './leave-fixture';

const t = createTestApp();
const { app, prisma } = t;

/** 測試班表為 09:00-18:00；取一個過去的週一作為補卡目標日。 */
const MON = pastMonday();

function pastMonday(daysBack = 7): string {
  const d = new Date(Date.now() - daysBack * 86_400_000);
  while (d.getUTCDay() !== 1) d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

const create = (cookies: string, body: Record<string, unknown>) =>
  request(app).post('/api/missing-punches').set('Cookie', cookies).send(body);

const baseBody = {
  workDate: MON,
  side: MissingPunchSide.CLOCK_OUT,
  punchTime: '18:00',
  reason: '忘記打下班卡',
};

/** 調整補卡規則。未指定的欄位維持 fixture 的預設。 */
async function setRules(data: Record<string, unknown>) {
  await prisma.systemSettings.update({ where: { id: 'singleton' }, data });
}

/**
 * 建立組織並預設把補卡期限設為不限。
 *
 * 測試用的補卡日期落在一週以上之前，若沿用 7 天的預設期限，
 * 每個與期限無關的測試都會先撞上期限錯誤。專門測期限的案例自行覆寫。
 */
async function buildOrg() {
  const org = await buildLeaveOrg(t);
  await setRules({ missingPunchDeadlineDays: 0 });
  return org;
}

/** 先建立一筆只有上班打卡的出勤紀錄，模擬忘打下班卡。 */
async function clockInOnly(userId: string, workDate = MON) {
  await prisma.attendanceRecord.create({
    data: {
      userId,
      workDate: new Date(workDate + 'T00:00:00.000Z'),
      clockInAt: taipei(workDate, '09:00'),
      status: 'missing_punch',
    },
  });
}

const hhmm = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-GB', { timeZone: 'Asia/Taipei', hour12: false }).slice(0, 5);

beforeEach(async () => {
  await resetDatabase(prisma);
});

afterAll(async () => {
  await closeTestPrisma();
});

describe('建立補卡申請', () => {
  it('合法申請建立成功並展開簽核關卡', async () => {
    const org = await buildOrg();
    await clockInOnly(org.staff.id);
    const cookies = await org.login(org.staff);

    const res = await create(cookies, baseBody);
    expect(res.status).toBe(201);
    expect(res.body.request.status).toBe('pending');
    expect(res.body.request.side).toBe(MissingPunchSide.CLOCK_OUT);
    expect(hhmm(res.body.request.punchAt)).toBe('18:00');

    const steps = await prisma.approvalStep.findMany({
      where: { requestType: RequestType.MISSING_PUNCH, requestId: res.body.request.id },
    });
    expect(steps).toHaveLength(1);
    expect(steps[0]!.approverId).toBe(org.manager.id);
  });

  it('未手動設定補卡規則時仍以預設規則送出成功', async () => {
    const org = await buildOrg();
    await clockInOnly(org.staff.id);
    // 只留預設規則，確認不依賴任何額外設定
    await prisma.approvalFlowRule.deleteMany({
      where: { requestType: RequestType.MISSING_PUNCH, isDefault: false },
    });
    const cookies = await org.login(org.staff);

    expect((await create(cookies, baseBody)).status).toBe(201);
  });

  it('補卡日期晚於今日被拒', async () => {
    const org = await buildOrg();
    const cookies = await org.login(org.staff);
    const future = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);

    const res = await create(cookies, { ...baseBody, workDate: future });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ErrorCode.MISSING_PUNCH_DATE_IN_FUTURE);
  });

  it('補卡日期非工作日被拒', async () => {
    const org = await buildOrg();
    const cookies = await org.login(org.staff);
    // 上一個週日
    const sunday = new Date(MON + 'T00:00:00.000Z');
    sunday.setUTCDate(sunday.getUTCDate() - 1);

    const res = await create(cookies, {
      ...baseBody,
      workDate: sunday.toISOString().slice(0, 10),
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ErrorCode.MISSING_PUNCH_DATE_NOT_WORKDAY);
  });

  it('該側已有打卡紀錄被拒', async () => {
    const org = await buildOrg();
    await clockInOnly(org.staff.id);
    const cookies = await org.login(org.staff);

    const res = await create(cookies, { ...baseBody, side: MissingPunchSide.CLOCK_IN });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ErrorCode.PUNCH_ALREADY_EXISTS);
  });

  it('同一日同一側重複申請被拒', async () => {
    const org = await buildOrg();
    await clockInOnly(org.staff.id);
    const cookies = await org.login(org.staff);

    await create(cookies, baseBody).expect(201);
    const res = await create(cookies, baseBody);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ErrorCode.MISSING_PUNCH_ALREADY_REQUESTED);
  });

  it('未填原因被拒', async () => {
    const org = await buildOrg();
    const cookies = await org.login(org.staff);

    const res = await create(cookies, { ...baseBody, reason: '   ' });
    expect(res.status).toBe(400);
  });
});

describe('補卡期限', () => {
  it('期限內通過', async () => {
    const org = await buildLeaveOrg(t);
    await setRules({ missingPunchDeadlineDays: 30 });
    await clockInOnly(org.staff.id);
    const cookies = await org.login(org.staff);

    expect((await create(cookies, baseBody)).status).toBe(201);
  });

  it('逾期被拒且錯誤參數含期限天數', async () => {
    const org = await buildLeaveOrg(t);
    await setRules({ missingPunchDeadlineDays: 1 });
    await clockInOnly(org.staff.id);
    const cookies = await org.login(org.staff);

    const res = await create(cookies, baseBody);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ErrorCode.MISSING_PUNCH_DEADLINE_EXCEEDED);
    expect(res.body.error.params.deadlineDays).toBe(1);
    expect(res.body.error.params.daysAgo).toBeGreaterThan(1);
  });

  it('設為 0 表示不限期限', async () => {
    const org = await buildLeaveOrg(t);
    await setRules({ missingPunchDeadlineDays: 0 });
    await clockInOnly(org.staff.id);
    const cookies = await org.login(org.staff);

    expect((await create(cookies, baseBody)).status).toBe(201);
  });
});

describe('每月次數上限', () => {
  /** 在同一個月份內取數個不同的工作日。 */
  function weekdaysInSameMonthAs(date: string, count: number): string[] {
    const out: string[] = [];
    const d = new Date(date + 'T00:00:00.000Z');
    const month = d.getUTCMonth();
    while (out.length < count) {
      const dow = d.getUTCDay();
      if (dow >= 1 && dow <= 5 && d.getUTCMonth() === month) {
        out.push(d.toISOString().slice(0, 10));
      }
      d.setUTCDate(d.getUTCDate() - 1);
      if (d.getUTCMonth() !== month) break;
    }
    return out;
  }

  it('超過上限被拒且錯誤參數含上限與已用次數', async () => {
    const org = await buildOrg();
    await setRules({ missingPunchMonthlyLimit: 2, missingPunchDeadlineDays: 0 });
    const days = weekdaysInSameMonthAs(MON, 3);
    if (days.length < 3) return; // 月初時同月工作日不足，略過
    const cookies = await org.login(org.staff);

    for (const d of days.slice(0, 2)) {
      await create(cookies, { ...baseBody, workDate: d }).expect(201);
    }
    const res = await create(cookies, { ...baseBody, workDate: days[2]! });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ErrorCode.MISSING_PUNCH_MONTHLY_LIMIT_EXCEEDED);
    expect(res.body.error.params.limit).toBe(2);
    expect(res.body.error.params.used).toBe(2);
  });

  it('待簽核中的申請也佔用次數', async () => {
    const org = await buildOrg();
    await setRules({ missingPunchMonthlyLimit: 1, missingPunchDeadlineDays: 0 });
    const days = weekdaysInSameMonthAs(MON, 2);
    if (days.length < 2) return;
    const cookies = await org.login(org.staff);

    const first = await create(cookies, { ...baseBody, workDate: days[0]! }).expect(201);
    expect(first.body.request.status).toBe('pending');

    const res = await create(cookies, { ...baseBody, workDate: days[1]! });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ErrorCode.MISSING_PUNCH_MONTHLY_LIMIT_EXCEEDED);
  });

  it('取消後釋放次數', async () => {
    const org = await buildOrg();
    await setRules({ missingPunchMonthlyLimit: 1, missingPunchDeadlineDays: 0 });
    const days = weekdaysInSameMonthAs(MON, 2);
    if (days.length < 2) return;
    const cookies = await org.login(org.staff);

    const first = await create(cookies, { ...baseBody, workDate: days[0]! }).expect(201);
    await request(app)
      .post('/api/missing-punches/' + first.body.request.id + '/cancel')
      .set('Cookie', cookies)
      .send({})
      .expect(200);

    expect((await create(cookies, { ...baseBody, workDate: days[1]! })).status).toBe(201);
  });

  it('次數依補卡日期所屬月份計算，跨月不互相佔用', async () => {
    const org = await buildOrg();
    await setRules({ missingPunchMonthlyLimit: 1, missingPunchDeadlineDays: 0 });
    const cookies = await org.login(org.staff);

    // 取兩個不同月份的工作日
    const a = pastMonday(7);
    const b = pastMonday(42);
    if (a.slice(0, 7) === b.slice(0, 7)) return;

    await create(cookies, { ...baseBody, workDate: a }).expect(201);
    expect((await create(cookies, { ...baseBody, workDate: b })).status).toBe(201);
  });

  it('設為 0 表示不限次數', async () => {
    const org = await buildOrg();
    await setRules({ missingPunchMonthlyLimit: 0, missingPunchDeadlineDays: 0 });
    const days = weekdaysInSameMonthAs(MON, 3);
    if (days.length < 3) return;
    const cookies = await org.login(org.staff);

    for (const d of days) {
      await create(cookies, { ...baseBody, workDate: d }).expect(201);
    }
  });
});

describe('補卡時刻的填寫方式', () => {
  it('自行輸入模式採用使用者的時刻', async () => {
    const org = await buildOrg();
    await setRules({ missingPunchTimeSource: MissingPunchTimeSource.MANUAL });
    await clockInOnly(org.staff.id);
    const cookies = await org.login(org.staff);

    const res = await create(cookies, { ...baseBody, punchTime: '17:30' }).expect(201);
    expect(hhmm(res.body.request.punchAt)).toBe('17:30');
  });

  it('自行輸入模式未提供時刻被拒', async () => {
    const org = await buildOrg();
    await setRules({ missingPunchTimeSource: MissingPunchTimeSource.MANUAL });
    await clockInOnly(org.staff.id);
    const cookies = await org.login(org.staff);

    const res = await create(cookies, { ...baseBody, punchTime: undefined });
    expect(res.status).toBe(400);
    expect(res.body.error.fields.some((f: { field: string }) => f.field === 'punchTime')).toBe(
      true,
    );
  });

  it('自行輸入的時刻超出班次區間被拒', async () => {
    const org = await buildOrg();
    await setRules({ missingPunchTimeSource: MissingPunchTimeSource.MANUAL });
    await clockInOnly(org.staff.id);
    const cookies = await org.login(org.staff);

    const res = await create(cookies, { ...baseBody, punchTime: '23:00' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ErrorCode.MISSING_PUNCH_TIME_OUTSIDE_SHIFT);
  });

  it('套用班表模式以班表時刻填入並忽略送出的時刻', async () => {
    const org = await buildOrg();
    await setRules({ missingPunchTimeSource: MissingPunchTimeSource.SCHEDULE });
    await clockInOnly(org.staff.id);
    const cookies = await org.login(org.staff);

    // 送出 10:00，但班表下班為 18:00，伺服端應忽略送出的值
    const res = await create(cookies, { ...baseBody, punchTime: '10:00' }).expect(201);
    expect(hhmm(res.body.request.punchAt)).toBe('18:00');
  });

  it('額度查詢回傳規則與剩餘次數', async () => {
    const org = await buildOrg();
    await setRules({
      missingPunchMonthlyLimit: 3,
      missingPunchDeadlineDays: 7,
      missingPunchTimeSource: MissingPunchTimeSource.SCHEDULE,
    });
    const cookies = await org.login(org.staff);

    const res = await request(app)
      .get(`/api/missing-punches/quota?workDate=${MON}&side=clock_out`)
      .set('Cookie', cookies)
      .expect(200);
    expect(res.body.monthlyLimit).toBe(3);
    expect(res.body.used).toBe(0);
    expect(res.body.remaining).toBe(3);
    expect(res.body.deadlineDays).toBe(7);
    expect(res.body.timeSource).toBe(MissingPunchTimeSource.SCHEDULE);
    expect(res.body.scheduledTime).toBe('18:00');
  });
});

describe('管理者補登不受補卡規則限制', () => {
  it('期限與次數皆用滿時管理者仍可直接補登', async () => {
    const org = await buildOrg();
    await setRules({ missingPunchDeadlineDays: 1, missingPunchMonthlyLimit: 0 });
    const adminCookies = await org.login(org.admin);
    const old = pastMonday(60);

    const res = await request(app)
      .post('/api/attendance/adjust')
      .set('Cookie', adminCookies)
      .send({
        userId: org.staff.id,
        workDate: old,
        clockInAt: taipei(old, '09:00').toISOString(),
        clockOutAt: taipei(old, '18:00').toISOString(),
        reason: '員工忘記打卡，經確認後補登',
      });
    expect(res.status).toBe(200);
  });
});
