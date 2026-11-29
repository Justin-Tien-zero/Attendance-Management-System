import { AuditAction, ErrorCode } from '@ams/shared';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays, toBusinessDate, weekdayOf } from '../lib/datetime';
import { hashPassword } from '../lib/password';
import { buildRoster } from '../modules/shift/shift.service';
import { cookieHeader, createTestApp } from './app-fixture';
import { closeTestPrisma, resetDatabase } from './db';
import {
  createAttendanceRecord,
  createDepartment,
  createShiftAssignment,
  createUser,
  createWorkSchedule,
  grantShiftEditor,
} from './factories';

/**
 * 逐日調班、調班權限、換班銜接限制、排班表與稽核。
 *
 * 調班只能作用於今天以後，因此日期一律由「今天」往後推算：
 * MON 為至少一週後的週一，避開「今天」與跨週邊界造成的飄移。
 */

const { app, prisma } = createTestApp();
const PASSWORD = 'Passw0rd';

const TODAY = toBusinessDate(new Date());
const MON = (() => {
  let d = addDays(TODAY, 7);
  while (weekdayOf(d) !== 1) d = addDays(d, 1);
  return d;
})();
const TUE = addDays(MON, 1);
const WED = addDays(MON, 2);
const THU = addDays(MON, 3);
const FRI = addDays(MON, 4);
const SAT = addDays(MON, 5);
const NEXT_MON = addDays(MON, 7);

async function login(email: string) {
  const res = await request(app).post('/api/auth/login').send({ email, password: PASSWORD });
  return cookieHeader(res.headers);
}

async function makeUser(overrides: Parameters<typeof createUser>[1] = {}) {
  const user = await createUser(prisma, overrides);
  await prisma.user.update({
    where: { id: user.id },
    data: { passwordHash: await hashPassword(PASSWORD) },
  });
  return user;
}

/**
 * 組織：製造處 ← 生產一課；另有生產二課。
 * 班別 A/B/C/G/G1，預設禁止組合 C→A、C→G、C→G1。
 */
async function org() {
  /** 時刻以距午夜的分鐘數指定 */
  const mk = (code: string, start: number, end: number, brk: [number, number] = [0, 0]) =>
    createWorkSchedule(prisma, {
      code,
      name: `${code}班`,
      startMinute: start,
      endMinute: end,
      breakStartMinute: brk[0],
      breakEndMinute: brk[1],
      isDefault: code === 'G',
    });
  const G = await mk('G', 480, 1000, [720, 760]);
  const A = await mk('A', 360, 840);
  const B = await mk('B', 840, 1320);
  const C = await mk('C', 1320, 360);
  const G1 = await mk('G1', 480, 960);
  for (const to of [A, G, G1]) {
    await prisma.shiftTransitionRule.create({
      data: { fromScheduleId: C.id, toScheduleId: to.id },
    });
  }

  const mfg = await createDepartment(prisma, { name: '製造處' });
  const line1 = await createDepartment(prisma, { name: '生產一課', parentId: mfg.id });
  const line2 = await createDepartment(prisma, { name: '生產二課' });

  const admin = await makeUser({ role: 'admin', workScheduleId: G.id, name: '管理者' });
  const assistant = await makeUser({ workScheduleId: G.id, departmentId: line1.id, name: '助理' });
  const manager = await makeUser({ workScheduleId: G.id, departmentId: line1.id, name: '課長' });
  await prisma.department.update({ where: { id: line1.id }, data: { managerId: manager.id } });
  const member = await makeUser({
    workScheduleId: G.id,
    departmentId: line1.id,
    managerId: manager.id,
    name: '組員甲',
  });
  const member2 = await makeUser({ workScheduleId: G.id, departmentId: line1.id, name: '組員乙' });
  const other = await makeUser({ workScheduleId: G.id, departmentId: line2.id, name: '二課組員' });

  return { G, A, B, C, G1, mfg, line1, line2, admin, assistant, manager, member, member2, other };
}

type Org = Awaited<ReturnType<typeof org>>;

async function assign(
  cookies: string,
  items: { userId: string; date: string; workScheduleId: string | null }[],
  reason?: string,
) {
  return request(app)
    .put('/api/shifts/assignments')
    .set('Cookie', cookies)
    .send({ items, ...(reason ? { reason } : {}) });
}

async function shiftOn(userId: string, date: string) {
  const row = await prisma.dailyShiftAssignment.findUnique({
    where: { userId_workDate: { userId, workDate: new Date(date + 'T00:00:00Z') } },
  });
  return row?.workScheduleId ?? null;
}

let o: Org;

beforeEach(async () => {
  await resetDatabase(prisma);
  o = await org();
});

afterAll(async () => {
  await closeTestPrisma();
});

describe('調班權限的授予', () => {
  it('管理者授予兩個部門後，助理可調整兩個部門的成員', async () => {
    const adminCookies = await login(o.admin.email);
    const grant = await request(app)
      .put(`/api/shifts/editor-departments/${o.assistant.id}`)
      .set('Cookie', adminCookies)
      .send({ departmentIds: [o.line1.id, o.line2.id] });
    expect(grant.status).toBe(200);

    const cookies = await login(o.assistant.email);
    const res = await assign(cookies, [
      { userId: o.member.id, date: TUE, workScheduleId: o.B.id },
      { userId: o.other.id, date: TUE, workScheduleId: o.B.id },
    ]);
    expect(res.status).toBe(200);
    expect(res.body.changed).toBe(2);
  });

  it('沒有調班權限的員工不能調整同事或自己', async () => {
    const cookies = await login(o.member.email);
    for (const userId of [o.member2.id, o.member.id]) {
      const res = await assign(cookies, [{ userId, date: TUE, workScheduleId: o.B.id }]);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe(ErrorCode.FORBIDDEN);
    }
  });

  it('部門主管未經授權不能調整部門成員', async () => {
    const cookies = await login(o.manager.email);
    const res = await assign(cookies, [{ userId: o.member.id, date: TUE, workScheduleId: o.B.id }]);
    expect(res.body.error.code).toBe(ErrorCode.FORBIDDEN);
  });

  it('不能調整授權範圍外的成員', async () => {
    await grantShiftEditor(prisma, o.assistant.id, [o.line1.id]);
    const cookies = await login(o.assistant.email);
    const res = await assign(cookies, [{ userId: o.other.id, date: TUE, workScheduleId: o.B.id }]);
    expect(res.body.error.code).toBe(ErrorCode.FORBIDDEN);
  });

  it('授權不遞迴至下層部門', async () => {
    await grantShiftEditor(prisma, o.assistant.id, [o.mfg.id]);
    const cookies = await login(o.assistant.email);
    const res = await assign(cookies, [{ userId: o.member.id, date: TUE, workScheduleId: o.B.id }]);
    expect(res.body.error.code).toBe(ErrorCode.FORBIDDEN);
  });

  it('擁有權限者不能調整自己的班別', async () => {
    await grantShiftEditor(prisma, o.assistant.id, [o.line1.id]);
    const cookies = await login(o.assistant.email);
    const res = await assign(cookies, [
      { userId: o.assistant.id, date: TUE, workScheduleId: o.B.id },
    ]);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe(ErrorCode.SHIFT_ASSIGN_SELF);
  });

  it('管理者可調整任何部門的成員', async () => {
    const cookies = await login(o.admin.email);
    const res = await assign(cookies, [
      { userId: o.member.id, date: TUE, workScheduleId: o.B.id },
      { userId: o.other.id, date: TUE, workScheduleId: o.B.id },
    ]);
    expect(res.status).toBe(200);
  });

  it('移除授權後立即失效', async () => {
    await grantShiftEditor(prisma, o.assistant.id, [o.line1.id]);
    const adminCookies = await login(o.admin.email);
    await request(app)
      .put(`/api/shifts/editor-departments/${o.assistant.id}`)
      .set('Cookie', adminCookies)
      .send({ departmentIds: [] });

    const cookies = await login(o.assistant.email);
    const res = await assign(cookies, [{ userId: o.member.id, date: TUE, workScheduleId: o.B.id }]);
    expect(res.body.error.code).toBe(ErrorCode.FORBIDDEN);
  });

  it('授權部門被停用時授權隨之失效', async () => {
    await grantShiftEditor(prisma, o.assistant.id, [o.line1.id]);
    await prisma.department.update({ where: { id: o.line1.id }, data: { isActive: false } });
    const cookies = await login(o.assistant.email);
    const res = await assign(cookies, [{ userId: o.member.id, date: TUE, workScheduleId: o.B.id }]);
    expect(res.body.error.code).toBe(ErrorCode.FORBIDDEN);
  });

  it('非管理者不能設定調班權限', async () => {
    const cookies = await login(o.manager.email);
    const res = await request(app)
      .put(`/api/shifts/editor-departments/${o.assistant.id}`)
      .set('Cookie', cookies)
      .send({ departmentIds: [o.line1.id] });
    expect(res.status).toBe(403);
  });

  it('/auth/me 的 canAssignShifts 反映授權', async () => {
    const before = await request(app)
      .get('/api/auth/me')
      .set('Cookie', await login(o.assistant.email));
    expect(before.body.user?.canAssignShifts ?? before.body.canAssignShifts).toBe(false);

    await grantShiftEditor(prisma, o.assistant.id, [o.line1.id]);
    const after = await request(app)
      .get('/api/auth/me')
      .set('Cookie', await login(o.assistant.email));
    expect(after.body.user?.canAssignShifts ?? after.body.canAssignShifts).toBe(true);

    const admin = await request(app)
      .get('/api/auth/me')
      .set('Cookie', await login(o.admin.email));
    expect(admin.body.user?.canAssignShifts ?? admin.body.canAssignShifts).toBe(true);
  });
});

describe('逐日調班', () => {
  let cookies: string;
  beforeEach(async () => {
    cookies = await login(o.admin.email);
  });

  it('指定未來某日的班別，其餘日期仍為基本班表', async () => {
    const res = await assign(cookies, [{ userId: o.member.id, date: TUE, workScheduleId: o.B.id }]);
    expect(res.status).toBe(200);

    const days = await request(app)
      .get('/api/holidays/working-days')
      .query({ from: MON, to: WED, userId: o.member.id })
      .set('Cookie', cookies);
    const byDate = new Map(
      (days.body.items as { date: string; scheduleCode: string; isAdjusted: boolean }[]).map(
        (d) => [d.date, d],
      ),
    );
    expect(byDate.get(TUE)).toMatchObject({ scheduleCode: 'B', isAdjusted: true });
    expect(byDate.get(MON)).toMatchObject({ scheduleCode: 'G', isAdjusted: false });
  });

  it('清除調班後回到基本班表', async () => {
    await createShiftAssignment(prisma, o.member.id, TUE, o.B.id);
    const res = await assign(cookies, [{ userId: o.member.id, date: TUE, workScheduleId: null }]);
    expect(res.body.changed).toBe(1);
    expect(await shiftOn(o.member.id, TUE)).toBeNull();
  });

  it('指定與基本班表相同的班別：成功但不留調班紀錄與稽核', async () => {
    const res = await assign(cookies, [{ userId: o.member.id, date: TUE, workScheduleId: o.G.id }]);
    expect(res.status).toBe(200);
    expect(res.body.changed).toBe(0);
    expect(await shiftOn(o.member.id, TUE)).toBeNull();
    expect(await prisma.auditLog.count({ where: { action: AuditAction.SHIFT_ASSIGNED } })).toBe(0);
  });

  describe('今天', () => {
    // 一週七天皆上班的基本班表，讓測試不受今天是星期幾影響
    async function everyDayUser() {
      const everyDay = await createWorkSchedule(prisma, {
        code: 'G7',
        workdays: [0, 1, 2, 3, 4, 5, 6],
      });
      return createUser(prisma, { workScheduleId: everyDay.id, departmentId: o.line1.id });
    }

    it('今天尚未打卡時可調整，打卡即依新班別判定', async () => {
      const user = await everyDayUser();
      const res = await assign(cookies, [{ userId: user.id, date: TODAY, workScheduleId: o.B.id }]);
      expect(res.status).toBe(200);

      const days = await request(app)
        .get('/api/holidays/working-days')
        .query({ from: TODAY, to: TODAY, userId: user.id })
        .set('Cookie', cookies);
      expect(days.body.items[0]).toMatchObject({ scheduleCode: 'B', shiftStartTime: '14:00' });
    });

    it('今天已上班打卡時鎖定', async () => {
      const user = await everyDayUser();
      await createAttendanceRecord(prisma, user.id, TODAY, { clockInAt: new Date() });
      const res = await assign(cookies, [{ userId: user.id, date: TODAY, workScheduleId: o.B.id }]);
      expect(res.body.error.code).toBe(ErrorCode.SHIFT_DATE_LOCKED);
      expect(res.body.error.params.lockedReason).toBe('clocked_in');
    });

    it('過去的日期鎖定', async () => {
      const user = await everyDayUser();
      const res = await assign(cookies, [
        { userId: user.id, date: addDays(TODAY, -1), workScheduleId: o.B.id },
      ]);
      expect(res.body.error.code).toBe(ErrorCode.SHIFT_DATE_LOCKED);
      expect(res.body.error.params.lockedReason).toBe('past');
    });
  });

  it('不能在基本班表的非工作日指定班別', async () => {
    const res = await assign(cookies, [{ userId: o.member.id, date: SAT, workScheduleId: o.C.id }]);
    expect(res.body.error.code).toBe(ErrorCode.SHIFT_DATE_NOT_WORKING_DAY);
    expect(res.body.error.params).toMatchObject({ userId: o.member.id, date: SAT });
  });

  it('不能在行事曆假日指定班別', async () => {
    await prisma.holiday.create({
      data: { date: new Date(WED + 'T00:00:00Z'), name: '國定假日', type: 'holiday' },
    });
    const res = await assign(cookies, [{ userId: o.member.id, date: WED, workScheduleId: o.B.id }]);
    expect(res.body.error.code).toBe(ErrorCode.SHIFT_DATE_NOT_WORKING_DAY);
  });

  it('該日已有待簽的請假單時拒絕', async () => {
    const type = await prisma.leaveType.create({ data: { code: 'annual', isSystem: true } });
    const leave = await prisma.leaveRequest.create({
      data: {
        userId: o.member.id,
        leaveTypeId: type.id,
        unit: 'full_day',
        startAt: new Date(`${TUE}T08:00:00+08:00`),
        endAt: new Date(`${TUE}T16:40:00+08:00`),
        totalMinutes: 480,
        reason: '休假',
        status: 'pending',
      },
    });
    const res = await assign(cookies, [{ userId: o.member.id, date: TUE, workScheduleId: o.C.id }]);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe(ErrorCode.SHIFT_DATE_HAS_REQUEST);
    expect(res.body.error.params).toMatchObject({ requestType: 'leave', requestId: leave.id });
  });

  it('該日已有已核准的加班單時拒絕', async () => {
    await prisma.overtimeRequest.create({
      data: {
        userId: o.member.id,
        workDate: new Date(TUE + 'T00:00:00Z'),
        startAt: new Date(`${TUE}T17:00:00+08:00`),
        endAt: new Date(`${TUE}T19:00:00+08:00`),
        requestedMinutes: 120,
        approvedMinutes: 120,
        compensationType: 'payment',
        reason: '趕工',
        status: 'approved',
      },
    });
    const res = await assign(cookies, [{ userId: o.member.id, date: TUE, workScheduleId: o.B.id }]);
    expect(res.body.error.code).toBe(ErrorCode.SHIFT_DATE_HAS_REQUEST);
    expect(res.body.error.params.requestType).toBe('overtime');
  });

  it('批次中有一筆不合規時整批拒絕，其餘日期皆未改變', async () => {
    const res = await assign(cookies, [
      { userId: o.member.id, date: MON, workScheduleId: o.B.id },
      { userId: o.member.id, date: TUE, workScheduleId: o.B.id },
      { userId: o.member.id, date: WED, workScheduleId: o.B.id },
      { userId: o.member.id, date: THU, workScheduleId: o.B.id },
      { userId: o.member.id, date: SAT, workScheduleId: o.B.id },
    ]);
    expect(res.body.error.code).toBe(ErrorCode.SHIFT_DATE_NOT_WORKING_DAY);
    expect(res.body.error.params.date).toBe(SAT);
    expect(await prisma.dailyShiftAssignment.count()).toBe(0);
  });

  it('變更基本班表後，有調班的日子仍適用調班的班別', async () => {
    await assign(cookies, [{ userId: o.member.id, date: TUE, workScheduleId: o.B.id }]);
    await prisma.user.update({ where: { id: o.member.id }, data: { workScheduleId: o.A.id } });

    const days = await request(app)
      .get('/api/holidays/working-days')
      .query({ from: TUE, to: WED, userId: o.member.id })
      .set('Cookie', cookies);
    expect(days.body.items.map((d: { scheduleCode: string }) => d.scheduleCode)).toEqual([
      'B',
      'A',
    ]);
  });
});

describe('換班銜接限制', () => {
  let cookies: string;
  beforeEach(async () => {
    cookies = await login(o.admin.email);
  });

  it('C 班隔天接 A 班被拒，指出日期與兩個班別代碼', async () => {
    await createShiftAssignment(prisma, o.member.id, MON, o.C.id);
    const res = await assign(cookies, [{ userId: o.member.id, date: TUE, workScheduleId: o.A.id }]);
    expect(res.body.error.code).toBe(ErrorCode.SHIFT_TRANSITION_FORBIDDEN);
    expect(res.body.error.params).toMatchObject({ date: TUE, fromCode: 'C', toCode: 'A' });
  });

  it('把前一日改成 C 班、隔日維持基本班表 G 班也被拒', async () => {
    const res = await assign(cookies, [{ userId: o.member.id, date: MON, workScheduleId: o.C.id }]);
    expect(res.body.error.code).toBe(ErrorCode.SHIFT_TRANSITION_FORBIDDEN);
    expect(res.body.error.params).toMatchObject({ date: TUE, fromCode: 'C', toCode: 'G' });
  });

  it('同一批次的結果一起檢核：週一週二 C 班、週三 G 班時於週三被拒', async () => {
    const res = await assign(cookies, [
      { userId: o.member.id, date: MON, workScheduleId: o.C.id },
      { userId: o.member.id, date: TUE, workScheduleId: o.C.id },
    ]);
    expect(res.body.error.code).toBe(ErrorCode.SHIFT_TRANSITION_FORBIDDEN);
    expect(res.body.error.params.date).toBe(WED);
  });

  it('整週改為 C 班時成功：C→C 允許，週五之後是週末', async () => {
    const res = await assign(
      cookies,
      [MON, TUE, WED, THU, FRI].map((date) => ({
        userId: o.member.id,
        date,
        workScheduleId: o.C.id,
      })),
    );
    expect(res.status).toBe(200);
    expect(res.body.changed).toBe(5);
  });

  it('C 班隔天接 B 班允許', async () => {
    await createShiftAssignment(prisma, o.member.id, MON, o.C.id);
    await createShiftAssignment(prisma, o.member.id, TUE, o.B.id);
    const res = await assign(cookies, [{ userId: o.member.id, date: TUE, workScheduleId: o.B.id }]);
    expect(res.status).toBe(200);
    // 再把週二由 B 改為 A 則違規
    const bad = await assign(cookies, [{ userId: o.member.id, date: TUE, workScheduleId: o.A.id }]);
    expect(bad.body.error.code).toBe(ErrorCode.SHIFT_TRANSITION_FORBIDDEN);
  });

  it('中間隔著週末時不檢核', async () => {
    const res = await assign(cookies, [
      { userId: o.member.id, date: FRI, workScheduleId: o.C.id },
      { userId: o.member.id, date: NEXT_MON, workScheduleId: o.A.id },
    ]);
    expect(res.status).toBe(200);
  });

  it('管理者新增 B→A 禁止組合後即生效', async () => {
    const add = await request(app)
      .post('/api/shifts/transition-rules')
      .set('Cookie', cookies)
      .send({ fromScheduleId: o.B.id, toScheduleId: o.A.id });
    expect(add.status).toBe(201);
    expect(add.body.rule).toMatchObject({ fromCode: 'B', toCode: 'A' });

    const res = await assign(cookies, [
      { userId: o.member.id, date: MON, workScheduleId: o.B.id },
      { userId: o.member.id, date: TUE, workScheduleId: o.A.id },
    ]);
    expect(res.body.error.code).toBe(ErrorCode.SHIFT_TRANSITION_FORBIDDEN);
  });

  it('重複的禁止組合被拒', async () => {
    const res = await request(app)
      .post('/api/shifts/transition-rules')
      .set('Cookie', cookies)
      .send({ fromScheduleId: o.C.id, toScheduleId: o.A.id });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe(ErrorCode.SHIFT_TRANSITION_RULE_DUPLICATE);
  });

  it('刪除禁止組合後不再擋下', async () => {
    const rule = await prisma.shiftTransitionRule.findFirstOrThrow({
      where: { fromScheduleId: o.C.id, toScheduleId: o.A.id },
    });
    const del = await request(app)
      .delete(`/api/shifts/transition-rules/${rule.id}`)
      .set('Cookie', cookies);
    expect(del.status).toBe(204);

    await createShiftAssignment(prisma, o.member.id, MON, o.C.id);
    const res = await assign(cookies, [{ userId: o.member.id, date: TUE, workScheduleId: o.A.id }]);
    expect(res.status).toBe(200);
  });

  it('非管理者不能維護禁止組合', async () => {
    await grantShiftEditor(prisma, o.assistant.id, [o.line1.id]);
    const assistantCookies = await login(o.assistant.email);
    const add = await request(app)
      .post('/api/shifts/transition-rules')
      .set('Cookie', assistantCookies)
      .send({ fromScheduleId: o.B.id, toScheduleId: o.A.id });
    expect(add.status).toBe(403);
    const list = await request(app)
      .get('/api/shifts/transition-rules')
      .set('Cookie', assistantCookies);
    expect(list.status).toBe(403);
  });
});

describe('部門排班表', () => {
  it('助理檢視授權部門的排班表，調班格有標示', async () => {
    await grantShiftEditor(prisma, o.assistant.id, [o.line1.id]);
    await createShiftAssignment(prisma, o.member.id, TUE, o.B.id);
    const cookies = await login(o.assistant.email);

    const res = await request(app)
      .get('/api/shifts/roster')
      .query({ departmentId: o.line1.id, from: MON, to: SAT })
      .set('Cookie', cookies);
    expect(res.status).toBe(200);

    const names = res.body.members.map((m: { name: string }) => m.name).sort();
    expect(names).toEqual(['助理', '組員乙', '組員甲', '課長'].sort());

    const member = res.body.members.find((m: { userId: string }) => m.userId === o.member.id);
    const cell = (date: string) => member.cells.find((c: { date: string }) => c.date === date);
    expect(cell(TUE)).toMatchObject({ scheduleCode: 'B', isAdjusted: true, lockedReason: null });
    expect(cell(MON)).toMatchObject({ scheduleCode: 'G', isAdjusted: false });
    expect(cell(SAT)).toMatchObject({ isWorkingDay: false, lockedReason: 'non_working_day' });
    expect(res.body.forbiddenTransitions).toHaveLength(3);
  });

  it('檢視未授權部門被拒', async () => {
    await grantShiftEditor(prisma, o.assistant.id, [o.line1.id]);
    const res = await request(app)
      .get('/api/shifts/roster')
      .query({ departmentId: o.line2.id, from: MON, to: FRI })
      .set('Cookie', await login(o.assistant.email));
    expect(res.status).toBe(403);
  });

  it('批次指定兩位成員一週的班別', async () => {
    await grantShiftEditor(prisma, o.assistant.id, [o.line1.id]);
    const cookies = await login(o.assistant.email);
    const items = [o.member.id, o.member2.id].flatMap((userId) =>
      [MON, TUE, WED, THU, FRI].map((date) => ({ userId, date, workScheduleId: o.B.id })),
    );
    const res = await assign(cookies, items);
    expect(res.body.changed).toBe(10);

    const roster = await request(app)
      .get('/api/shifts/roster')
      .query({ departmentId: o.line1.id, from: MON, to: FRI })
      .set('Cookie', cookies);
    const adjusted = roster.body.members
      .flatMap((m: { cells: { isAdjusted: boolean }[] }) => m.cells)
      .filter((c: { isAdjusted: boolean }) => c.isAdjusted);
    expect(adjusted).toHaveLength(10);
  });

  it('查詢區間超過上限被拒', async () => {
    const res = await request(app)
      .get('/api/shifts/roster')
      .query({ departmentId: o.line1.id, from: MON, to: addDays(MON, 62) })
      .set('Cookie', await login(o.admin.email));
    expect(res.body.error.code).toBe(ErrorCode.DATE_RANGE_TOO_LONG);
  });

  it('排班表的查詢次數不隨成員數增加', async () => {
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
    const actor = { userId: o.admin.id, role: 'admin' as const };
    const q = { departmentId: o.line1.id, from: MON, to: FRI };

    await buildRoster(client, actor, q);
    const baseline = count;

    for (let i = 0; i < 15; i += 1) {
      const u = await createUser(prisma, { workScheduleId: o.G.id, departmentId: o.line1.id });
      await createShiftAssignment(prisma, u.id, TUE, o.B.id);
    }
    count = 0;
    await buildRoster(client, actor, q);
    expect(count).toBe(baseline);
  });
});

describe('調班稽核', () => {
  it('調班留下操作者、對象、日期與前後班別', async () => {
    await grantShiftEditor(prisma, o.assistant.id, [o.line1.id]);
    const cookies = await login(o.assistant.email);
    await assign(cookies, [{ userId: o.member.id, date: TUE, workScheduleId: o.B.id }], '支援夜班');

    const logs = await prisma.auditLog.findMany({ where: { action: AuditAction.SHIFT_ASSIGNED } });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      actorId: o.assistant.id,
      entityType: 'user',
      entityId: o.member.id,
      reason: '支援夜班',
    });
    expect(logs[0]!.before).toMatchObject({ date: TUE, code: 'G' });
    expect(logs[0]!.after).toMatchObject({ date: TUE, code: 'B' });
  });
});

describe('調班權限的可視範圍', () => {
  it('調班權限者可讀成員班表，但不能讀其出勤報表', async () => {
    await grantShiftEditor(prisma, o.assistant.id, [o.line1.id]);
    const cookies = await login(o.assistant.email);

    const shifts = await request(app)
      .get('/api/holidays/working-days')
      .query({ from: MON, to: FRI, userId: o.member2.id })
      .set('Cookie', cookies);
    expect(shifts.status).toBe(200);

    const [y, m] = MON.split('-').map(Number);
    const report = await request(app)
      .get('/api/reports/monthly')
      .query({ userId: o.member2.id, year: y, month: m })
      .set('Cookie', cookies);
    expect(report.status).toBe(403);
  });

  it('無管理關係也無調班權限者不能查詢同事班表', async () => {
    const res = await request(app)
      .get('/api/holidays/working-days')
      .query({ from: MON, to: FRI, userId: o.member2.id })
      .set('Cookie', await login(o.member.email));
    expect(res.status).toBe(403);
  });
});

describe('班表刪除的使用中檢查', () => {
  it('被調班引用的班表不能刪除', async () => {
    const extra = await createWorkSchedule(prisma, { code: 'X' });
    await createShiftAssignment(prisma, o.member.id, addDays(TODAY, -30), extra.id);
    const res = await request(app)
      .delete(`/api/work-schedules/${extra.id}`)
      .set('Cookie', await login(o.admin.email));
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({
      code: ErrorCode.SCHEDULE_IN_USE,
      params: { assignedUserCount: 0, assignmentCount: 1, ruleCount: 0 },
    });
  });

  it('被禁止組合引用的班表不能刪除', async () => {
    // A 班沒有任何人以其為基本班表，但出現在 C→A 禁止組合中
    const res = await request(app)
      .delete(`/api/work-schedules/${o.A.id}`)
      .set('Cookie', await login(o.admin.email));
    expect(res.body.error).toMatchObject({
      code: ErrorCode.SCHEDULE_IN_USE,
      params: { ruleCount: 1 },
    });
  });
});
