import { AttendanceStatus, MissingPunchSide, RequestType } from '@ams/shared';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from './app-fixture';
import { closeTestPrisma, resetDatabase } from './db';
import { buildLeaveOrg, taipei } from './leave-fixture';

const t = createTestApp();
const { app, prisma, mailer } = t;

function pastMonday(daysBack = 7): string {
  const d = new Date(Date.now() - daysBack * 86_400_000);
  while (d.getUTCDay() !== 1) d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}
const MON = pastMonday();

const hhmm = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-GB', { timeZone: 'Asia/Taipei', hour12: false }).slice(0, 5);

/** 建立組織並解除補卡期限，讓測試可使用一週以上之前的日期。 */
async function buildOrg() {
  const org = await buildLeaveOrg(t);
  await prisma.systemSettings.update({
    where: { id: 'singleton' },
    data: { missingPunchDeadlineDays: 0 },
  });
  return org;
}

/** 只打上班卡，模擬忘打下班卡的一天。 */
async function clockInOnly(userId: string, at = '09:00', workDate = MON) {
  await prisma.attendanceRecord.create({
    data: {
      userId,
      workDate: new Date(workDate + 'T00:00:00.000Z'),
      clockInAt: taipei(workDate, at),
      status: AttendanceStatus.MISSING_PUNCH,
    },
  });
}

async function submit(cookies: string, body: Record<string, unknown> = {}) {
  const res = await request(app)
    .post('/api/missing-punches')
    .set('Cookie', cookies)
    .send({
      workDate: MON,
      side: MissingPunchSide.CLOCK_OUT,
      punchTime: '18:00',
      reason: '忘記打下班卡',
      ...body,
    });
  if (res.status !== 201) throw new Error('送單失敗: ' + JSON.stringify(res.body));
  return res.body.request.id as string;
}

const stepOf = async (requestId: string) =>
  prisma.approvalStep.findFirstOrThrow({
    where: { requestType: RequestType.MISSING_PUNCH, requestId, stepOrder: 1 },
  });

beforeEach(async () => {
  await resetDatabase(prisma);
  mailer.clear();
});

afterAll(async () => {
  await closeTestPrisma();
});

describe('補卡單納入簽核流程', () => {
  it('待簽清單同時含三種單據，補卡項目帶出補卡日期與側別', async () => {
    const org = await buildOrg();
    const staffCookies = await org.login(org.staff);
    await clockInOnly(org.staff.id);
    await submit(staffCookies);

    const managerCookies = await org.login(org.manager);
    const res = await request(app)
      .get('/api/approvals/pending')
      .set('Cookie', managerCookies)
      .expect(200);

    const mp = res.body.items.find(
      (i: { requestType: string }) => i.requestType === RequestType.MISSING_PUNCH,
    );
    expect(mp).toBeDefined();
    expect(mp.workDate).toBe(MON);
    expect(mp.missingPunchSide).toBe(MissingPunchSide.CLOCK_OUT);
    expect(mp.requesterName).toBe(org.staff.name);
  });

  it('可依補卡類型篩選待簽清單', async () => {
    const org = await buildOrg();
    const staffCookies = await org.login(org.staff);
    await clockInOnly(org.staff.id);
    await submit(staffCookies);

    const managerCookies = await org.login(org.manager);
    const res = await request(app)
      .get('/api/approvals/pending?requestType=missing_punch')
      .set('Cookie', managerCookies)
      .expect(200);
    expect(res.body.items.length).toBeGreaterThan(0);
    expect(
      res.body.items.every(
        (i: { requestType: string }) => i.requestType === RequestType.MISSING_PUNCH,
      ),
    ).toBe(true);
  });

  it('送出後第一關簽核人收到通知', async () => {
    const org = await buildOrg();
    const staffCookies = await org.login(org.staff);
    await clockInOnly(org.staff.id);
    mailer.clear();
    await submit(staffCookies);

    expect(mailer.sent.some((m) => m.to === org.manager.email)).toBe(true);
  });
});

describe('補卡核准的效果', () => {
  it('核准後寫入下班時間、狀態轉為正常且工時計入', async () => {
    const org = await buildOrg();
    const staffCookies = await org.login(org.staff);
    await clockInOnly(org.staff.id);
    const requestId = await submit(staffCookies);

    const step = await stepOf(requestId);
    await request(app)
      .post('/api/approvals/steps/' + step.id + '/approve')
      .set('Cookie', await org.login(org.manager))
      .send({})
      .expect(200);

    const record = await prisma.attendanceRecord.findUniqueOrThrow({
      where: {
        userId_workDate: { userId: org.staff.id, workDate: new Date(MON + 'T00:00:00.000Z') },
      },
    });
    expect(record.clockOutAt).not.toBeNull();
    expect(hhmm(record.clockOutAt!.toISOString())).toBe('18:00');
    expect(record.status).toBe(AttendanceStatus.NORMAL);
    expect(record.workMinutes).toBeGreaterThan(0);
    // 來源可追回該張補卡單，且不標記為管理者的人工調整
    expect(record.correctedByRequestId).toBe(requestId);
    expect(record.isManuallyAdjusted).toBe(false);

    const updated = await prisma.missingPunchRequest.findUniqueOrThrow({
      where: { id: requestId },
    });
    expect(updated.status).toBe('approved');
  });

  it('補登的時刻仍會被判定為遲到', async () => {
    const org = await buildOrg();
    const staffCookies = await org.login(org.staff);
    // 當天只有下班卡，補上班卡且補登時刻晚於 09:00 + 10 分緩衝
    await prisma.attendanceRecord.create({
      data: {
        userId: org.staff.id,
        workDate: new Date(MON + 'T00:00:00.000Z'),
        clockOutAt: taipei(MON, '18:00'),
        status: AttendanceStatus.MISSING_PUNCH,
      },
    });
    const requestId = await submit(staffCookies, {
      side: MissingPunchSide.CLOCK_IN,
      punchTime: '09:30',
    });

    const step = await stepOf(requestId);
    await request(app)
      .post('/api/approvals/steps/' + step.id + '/approve')
      .set('Cookie', await org.login(org.manager))
      .send({})
      .expect(200);

    const record = await prisma.attendanceRecord.findUniqueOrThrow({
      where: {
        userId_workDate: { userId: org.staff.id, workDate: new Date(MON + 'T00:00:00.000Z') },
      },
    });
    expect(record.status).toBe(AttendanceStatus.LATE);
  });

  it('駁回後不寫入任何打卡時間，該日維持缺卡', async () => {
    const org = await buildOrg();
    const staffCookies = await org.login(org.staff);
    await clockInOnly(org.staff.id);
    const requestId = await submit(staffCookies);

    const step = await stepOf(requestId);
    await request(app)
      .post('/api/approvals/steps/' + step.id + '/reject')
      .set('Cookie', await org.login(org.manager))
      .send({ comment: '當天請假，不需補卡' })
      .expect(200);

    const record = await prisma.attendanceRecord.findUniqueOrThrow({
      where: {
        userId_workDate: { userId: org.staff.id, workDate: new Date(MON + 'T00:00:00.000Z') },
      },
    });
    expect(record.clockOutAt).toBeNull();
    expect(record.status).toBe(AttendanceStatus.MISSING_PUNCH);

    const updated = await prisma.missingPunchRequest.findUniqueOrThrow({
      where: { id: requestId },
    });
    expect(updated.status).toBe('rejected');
  });

  it('核准補卡單 MUST NOT 觸碰請假或加班的資料表', async () => {
    const org = await buildOrg();
    const staffCookies = await org.login(org.staff);
    await clockInOnly(org.staff.id);
    const requestId = await submit(staffCookies);

    const before = {
      leaves: await prisma.leaveRequest.count(),
      overtimes: await prisma.overtimeRequest.count(),
    };
    const step = await stepOf(requestId);
    await request(app)
      .post('/api/approvals/steps/' + step.id + '/approve')
      .set('Cookie', await org.login(org.manager))
      .send({})
      .expect(200);

    expect(await prisma.leaveRequest.count()).toBe(before.leaves);
    expect(await prisma.overtimeRequest.count()).toBe(before.overtimes);
  });
});

describe('補卡申請的查詢', () => {
  it('詳情含簽核歷程', async () => {
    const org = await buildOrg();
    const staffCookies = await org.login(org.staff);
    await clockInOnly(org.staff.id);
    const requestId = await submit(staffCookies);

    const res = await request(app)
      .get('/api/missing-punches/' + requestId)
      .set('Cookie', staffCookies)
      .expect(200);
    expect(res.body.request.workDate).toBe(MON);
    expect(res.body.approvalHistory).toHaveLength(1);
    expect(res.body.approvalHistory[0].approverId).toBe(org.manager.id);
  });

  it('清單預設只含自己的申請', async () => {
    const org = await buildOrg();
    const staffCookies = await org.login(org.staff);
    await clockInOnly(org.staff.id);
    await submit(staffCookies);

    const res = await request(app)
      .get('/api/missing-punches')
      .set('Cookie', await org.login(org.colleague))
      .expect(200);
    expect(res.body.items).toHaveLength(0);
  });

  it('一般使用者查他人的申請被拒', async () => {
    const org = await buildOrg();
    const staffCookies = await org.login(org.staff);
    await clockInOnly(org.staff.id);
    const requestId = await submit(staffCookies);

    const res = await request(app)
      .get('/api/missing-punches/' + requestId)
      .set('Cookie', await org.login(org.colleague));
    expect(res.status).toBe(403);
  });

  it('主管可查詢管理鏈下層的申請', async () => {
    const org = await buildOrg();
    const staffCookies = await org.login(org.staff);
    await clockInOnly(org.staff.id);
    const requestId = await submit(staffCookies);

    const res = await request(app)
      .get('/api/missing-punches/' + requestId)
      .set('Cookie', await org.login(org.manager));
    expect(res.status).toBe(200);
  });
});

describe('報表的補卡次數', () => {
  /** 取該補卡日期所屬月份的個人月報摘要。 */
  async function monthlySummary(cookies: string, userId: string) {
    const [year, month] = MON.split('-').map(Number);
    const res = await request(app)
      .get(`/api/reports/monthly?year=${year}&month=${month}&userId=${userId}`)
      .set('Cookie', cookies)
      .expect(200);
    return res.body as {
      summary: { missingPunchDays: number; correctedDays: number; workMinutes: number };
      days: { date: string; isCorrected: boolean }[];
    };
  }

  it('核准前後的缺卡日數與補卡次數變化正確', async () => {
    const org = await buildOrg();
    const staffCookies = await org.login(org.staff);
    await clockInOnly(org.staff.id);
    const requestId = await submit(staffCookies);
    const adminCookies = await org.login(org.admin);

    const before = await monthlySummary(adminCookies, org.staff.id);
    expect(before.summary.missingPunchDays).toBe(1);
    expect(before.summary.correctedDays).toBe(0);

    const step = await stepOf(requestId);
    await request(app)
      .post('/api/approvals/steps/' + step.id + '/approve')
      .set('Cookie', await org.login(org.manager))
      .send({})
      .expect(200);

    const after = await monthlySummary(adminCookies, org.staff.id);
    expect(after.summary.missingPunchDays).toBe(0);
    expect(after.summary.correctedDays).toBe(1);
    expect(after.summary.workMinutes).toBeGreaterThan(0);
    expect(after.days.find((d) => d.date === MON)?.isCorrected).toBe(true);
  });

  it('待簽核中的補卡不計入補卡次數', async () => {
    const org = await buildOrg();
    const staffCookies = await org.login(org.staff);
    await clockInOnly(org.staff.id);
    await submit(staffCookies);

    const summary = await monthlySummary(await org.login(org.admin), org.staff.id);
    expect(summary.summary.correctedDays).toBe(0);
    expect(summary.summary.missingPunchDays).toBe(1);
  });

  it('部門報表可依補卡次數排序，CSV 含補卡次數欄位', async () => {
    const org = await buildOrg();
    const staffCookies = await org.login(org.staff);
    await clockInOnly(org.staff.id);
    const requestId = await submit(staffCookies);
    const step = await stepOf(requestId);
    await request(app)
      .post('/api/approvals/steps/' + step.id + '/approve')
      .set('Cookie', await org.login(org.manager))
      .send({})
      .expect(200);

    const [year, month] = MON.split('-').map(Number);
    const adminCookies = await org.login(org.admin);

    const sorted = await request(app)
      .get(
        `/api/reports/department?year=${year}&month=${month}&sortBy=correctedDays&sortOrder=desc`,
      )
      .set('Cookie', adminCookies)
      .expect(200);
    expect(sorted.body.items[0].correctedDays).toBe(1);

    for (const [locale, header] of [
      ['zh-TW', '補卡次數'],
      ['en', 'Corrections'],
    ] as const) {
      const csv = await request(app)
        .get(`/api/reports/department/export?year=${year}&month=${month}&locale=${locale}`)
        .set('Cookie', adminCookies)
        .expect(200);
      expect(csv.text.split(/\r?\n/)[0]).toContain(header);
    }
  });
});
