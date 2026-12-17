import { AuditAction, ErrorCode, type MobilityCaseDetail } from '@ams/shared';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from './app-fixture';
import { closeTestPrisma, resetDatabase } from './db';
import { createAttendanceRecord } from './factories';
import {
  grantCoordinator,
  inPlaybook,
  jpPlaybook,
  loginUser,
  seedPlaybook,
} from './mobility-fixture';

/**
 * 外派案件：承辦權限、案件與成員、錨點事件與待辦展開、住址變更的取代、存取權限。
 */

const { app, prisma } = createTestApp();

beforeEach(async () => {
  await resetDatabase(prisma);
});

afterAll(async () => {
  await closeTestPrisma();
});

type Session = Awaited<ReturnType<typeof loginUser>>;

/** 管理者、日本承辦人、外派者與其直屬主管；兩本手冊於 2027-01-01 生效。 */
async function world() {
  await seedPlaybook(prisma, jpPlaybook());
  await seedPlaybook(prisma, inPlaybook());
  const admin = await loginUser(app, prisma, { role: 'admin' });
  const coordinator = await loginUser(app, prisma, { name: '承辦人' });
  await grantCoordinator(prisma, coordinator.user.id, ['JP']);
  const manager = await loginUser(app, prisma, { name: '主管' });
  const assignee = await loginUser(app, prisma, { name: '工程師', managerId: manager.user.id });
  return { admin, coordinator, manager, assignee };
}

async function openCase(by: Session, assigneeId: string, hostCountry = 'JP') {
  const res = await request(app)
    .post('/api/mobility/cases')
    .set('Cookie', by.cookie)
    .send({ assigneeId, hostCountry });
  expect(res.status).toBe(201);
  return res.body.case as MobilityCaseDetail;
}

async function addMember(by: Session, caseId: string, relation: string, name: string) {
  const res = await request(app)
    .post(`/api/mobility/cases/${caseId}/members`)
    .set('Cookie', by.cookie)
    .send({ relation, name });
  expect(res.status).toBe(201);
  return res.body.member.id as string;
}

function recordEvent(
  by: Session,
  caseId: string,
  event: { type: string; occurredOn: string; occurredTime?: string | null; memberIds: string[] },
) {
  return request(app)
    .post(`/api/mobility/cases/${caseId}/events`)
    .set('Cookie', by.cookie)
    .send(event);
}

async function detail(by: Session, caseId: string) {
  const res = await request(app).get(`/api/mobility/cases/${caseId}`).set('Cookie', by.cookie);
  expect(res.status).toBe(200);
  return res.body.case as MobilityCaseDetail;
}

/** 開案、加入配偶與子女，回傳案件與三位成員的 id。 */
async function familyCase(by: Session, assigneeId: string) {
  const opened = await openCase(by, assigneeId);
  const self = opened.members[0]!.id;
  const spouse = await addMember(by, opened.id, 'spouse', '配偶');
  const child = await addMember(by, opened.id, 'child', '子女');
  return { caseId: opened.id, self, spouse, child };
}

const codesOf = (c: MobilityCaseDetail, memberId?: string | null) =>
  c.tasks
    .filter((t) => memberId === undefined || t.memberId === memberId)
    .map((t) => t.step.code)
    .sort();

describe('外派承辦權限的授予', () => {
  it('授予日本承辦權限：可檢視並處理派駐日本的案件，並寫入稽核紀錄', async () => {
    const { admin, assignee } = await world();
    const hr = await loginUser(app, prisma);

    const granted = await request(app)
      .put(`/api/mobility/coordinators/${hr.user.id}/JP`)
      .set('Cookie', admin.cookie);
    expect(granted.status).toBe(204);

    const opened = await openCase(hr, assignee.user.id);
    expect((await detail(hr, opened.id)).canCoordinate).toBe(true);

    const audit = await prisma.auditLog.findFirst({
      where: { action: AuditAction.MOBILITY_COORDINATOR_GRANTED, entityId: hr.user.id },
    });
    expect(audit?.actorId).toBe(admin.user.id);

    const me = await request(app).get('/api/auth/me').set('Cookie', hr.cookie);
    const user = me.body.user ?? me.body;
    expect(user.mobilityCoordinatorCountries).toEqual(['JP']);
  });

  it('收回權限後，再讀取派駐日本的案件被拒絕', async () => {
    const { admin, assignee } = await world();
    const hr = await loginUser(app, prisma);
    await request(app)
      .put(`/api/mobility/coordinators/${hr.user.id}/JP`)
      .set('Cookie', admin.cookie);
    const opened = await openCase(hr, assignee.user.id);

    const revoked = await request(app)
      .delete(`/api/mobility/coordinators/${hr.user.id}/JP`)
      .set('Cookie', admin.cookie);
    expect(revoked.status).toBe(204);

    const res = await request(app).get(`/api/mobility/cases/${opened.id}`).set('Cookie', hr.cookie);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe(ErrorCode.FORBIDDEN);
    expect(
      await prisma.auditLog.count({ where: { action: AuditAction.MOBILITY_COORDINATOR_REVOKED } }),
    ).toBe(1);
  });

  it('一般使用者授予權限被拒絕', async () => {
    const { coordinator, assignee } = await world();
    const res = await request(app)
      .put(`/api/mobility/coordinators/${assignee.user.id}/JP`)
      .set('Cookie', coordinator.cookie);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe(ErrorCode.FORBIDDEN);
  });

  it('不能授予非在職的使用者', async () => {
    const { admin } = await world();
    const former = await loginUser(app, prisma, { status: 'resigned' });
    const res = await request(app)
      .put(`/api/mobility/coordinators/${former.user.id}/JP`)
      .set('Cookie', admin.cookie);
    expect(res.body.error.code).toBe(ErrorCode.MOBILITY_USER_INACTIVE);
  });

  it('管理者的 /auth/me 列出所有國家，沒有權限者為空陣列', async () => {
    const { admin, assignee } = await world();
    const adminMe = await request(app).get('/api/auth/me').set('Cookie', admin.cookie);
    expect((adminMe.body.user ?? adminMe.body).mobilityCoordinatorCountries).toEqual([
      'IN',
      'JP',
      'TW',
    ]);
    const me = await request(app).get('/api/auth/me').set('Cookie', assignee.cookie);
    expect((me.body.user ?? me.body).mobilityCoordinatorCountries).toEqual([]);
  });
});

describe('外派案件與成員', () => {
  it('建立案件：狀態為進行中、派駐地時區為東京，本人自動成為成員', async () => {
    const { coordinator, assignee } = await world();
    const opened = await openCase(coordinator, assignee.user.id);
    expect(opened).toMatchObject({
      status: 'active',
      hostCountry: 'JP',
      originCountry: 'TW',
      hostTimezone: 'Asia/Tokyo',
    });
    expect(opened.members).toEqual([
      expect.objectContaining({ relation: 'self', name: '工程師', userId: assignee.user.id }),
    ]);
  });

  it('沒有手冊的國家：查無手冊', async () => {
    const { admin, assignee } = await world();
    await prisma.mobilityPlaybook.deleteMany({ where: { hostCountry: 'IN' } });
    const res = await request(app)
      .post('/api/mobility/cases')
      .set('Cookie', admin.cookie)
      .send({ assigneeId: assignee.user.id, hostCountry: 'IN' });
    expect(res.body.error.code).toBe(ErrorCode.MOBILITY_PLAYBOOK_NOT_FOUND);
  });

  it('重複的進行中案件被拒絕', async () => {
    const { admin, assignee } = await world();
    await openCase(admin, assignee.user.id);
    const res = await request(app)
      .post('/api/mobility/cases')
      .set('Cookie', admin.cookie)
      .send({ assigneeId: assignee.user.id, hostCountry: 'IN' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe(ErrorCode.MOBILITY_ACTIVE_CASE_EXISTS);
  });

  it('承辦人不能為他國建立案件', async () => {
    const { coordinator, assignee } = await world();
    const res = await request(app)
      .post('/api/mobility/cases')
      .set('Cookie', coordinator.cookie)
      .send({ assigneeId: assignee.user.id, hostCountry: 'IN' });
    expect(res.body.error.code).toBe(ErrorCode.FORBIDDEN);
  });

  it('不能為非在職的使用者建立案件', async () => {
    const { admin } = await world();
    const former = await loginUser(app, prisma, { status: 'suspended' });
    const res = await request(app)
      .post('/api/mobility/cases')
      .set('Cookie', admin.cookie)
      .send({ assigneeId: former.user.id, hostCountry: 'JP' });
    expect(res.body.error.code).toBe(ErrorCode.MOBILITY_USER_INACTIVE);
  });

  it('新增配偶：成員出現在案件中，且不產生任何系統帳號', async () => {
    const { coordinator, assignee } = await world();
    const opened = await openCase(coordinator, assignee.user.id);
    const users = await prisma.user.count();
    await addMember(coordinator, opened.id, 'spouse', '王小美');

    const after = await detail(coordinator, opened.id);
    expect(after.members[1]).toMatchObject({ relation: 'spouse', name: '王小美', userId: null });
    expect(await prisma.user.count()).toBe(users);
  });

  it('成員資料不含證件號碼：附帶護照號碼的請求被拒絕且不會儲存', async () => {
    const { coordinator, assignee } = await world();
    const opened = await openCase(coordinator, assignee.user.id);
    const res = await request(app)
      .post(`/api/mobility/cases/${opened.id}/members`)
      .set('Cookie', coordinator.cookie)
      .send({ relation: 'spouse', name: '王小美', passportNo: 'X1234567' });
    expect(res.status).toBe(400);
    expect(await prisma.mobilityCaseMember.count({ where: { caseId: opened.id } })).toBe(1);
  });

  it('已結案的案件拒絕所有變更，重新開啟後恢復', async () => {
    const { coordinator, assignee } = await world();
    const opened = await openCase(coordinator, assignee.user.id);
    const self = opened.members[0]!.id;

    const closed = await request(app)
      .patch(`/api/mobility/cases/${opened.id}`)
      .set('Cookie', coordinator.cookie)
      .send({ status: 'closed' });
    expect(closed.body.case.status).toBe('closed');

    const event = await recordEvent(coordinator, opened.id, {
      type: 'arrival',
      occurredOn: '2027-04-01',
      memberIds: [self],
    });
    expect(event.status).toBe(409);
    expect(event.body.error.code).toBe(ErrorCode.MOBILITY_CASE_CLOSED);
    const member = await request(app)
      .post(`/api/mobility/cases/${opened.id}/members`)
      .set('Cookie', coordinator.cookie)
      .send({ relation: 'child', name: '子女' });
    expect(member.body.error.code).toBe(ErrorCode.MOBILITY_CASE_CLOSED);

    await request(app)
      .patch(`/api/mobility/cases/${opened.id}`)
      .set('Cookie', coordinator.cookie)
      .send({ status: 'active' });
    const retried = await recordEvent(coordinator, opened.id, {
      type: 'arrival',
      occurredOn: '2027-04-01',
      memberIds: [self],
    });
    expect(retried.status).toBe(201);
  });
});

describe('錨點事件與待辦展開', () => {
  it('登錄預計抵達日：依適用對象展開，含抵達前的步驟', async () => {
    const { coordinator, assignee } = await world();
    const { caseId, self, spouse, child } = await familyCase(coordinator, assignee.user.id);

    const res = await recordEvent(coordinator, caseId, {
      type: 'arrival',
      occurredOn: '2027-04-01',
      memberIds: [self, spouse, child],
    });
    expect(res.status).toBe(201);

    const after = await detail(coordinator, caseId);
    expect(codesOf(after, self)).toEqual(['arr.self_bank', 'pre.coe', 'pre.visa']);
    expect(codesOf(after, spouse)).toEqual([
      'arr.spouse_after_bank',
      'arr.spouse_insurance',
      'pre.coe',
      'pre.visa',
    ]);
    expect(codesOf(after, child)).toEqual(['arr.school', 'pre.coe', 'pre.visa']);
    // 以戶辦理的轉入申報只有一筆
    expect(codesOf(after, null)).toEqual(['arr.moving_in']);

    const coe = after.tasks.find((t) => t.step.code === 'pre.coe' && t.memberId === self)!;
    expect(coe.dueAt).toBe('2027-01-31T14:59:59.999Z');
    expect(after.events[0]).toMatchObject({ type: 'arrival', effectiveFrom: '2027-01-01' });

    // 每筆待辦都有建立紀錄
    expect(coe.activities).toEqual([
      expect.objectContaining({ fromStatus: null, toStatus: 'todo' }),
    ]);
  });

  it('前置待辦依步驟相依對應：配偶的保險相依以戶辦理的轉入申報', async () => {
    const { coordinator, assignee } = await world();
    const { caseId, self, spouse } = await familyCase(coordinator, assignee.user.id);
    await recordEvent(coordinator, caseId, {
      type: 'arrival',
      occurredOn: '2027-04-01',
      memberIds: [self, spouse],
    });
    const after = await detail(coordinator, caseId);
    const movingIn = after.tasks.find((t) => t.step.code === 'arr.moving_in')!;
    const insurance = after.tasks.find((t) => t.step.code === 'arr.spouse_insurance')!;
    expect(insurance.prerequisiteTaskIds).toEqual([movingIn.id]);
    expect(insurance.isWaiting).toBe(true);
  });

  it('眷屬晚到：只為配偶展開，外派者既有的待辦不變', async () => {
    const { coordinator, assignee } = await world();
    const { caseId, self, spouse } = await familyCase(coordinator, assignee.user.id);
    await recordEvent(coordinator, caseId, {
      type: 'arrival',
      occurredOn: '2027-04-01',
      memberIds: [self],
    });
    const before = await detail(coordinator, caseId);

    const res = await recordEvent(coordinator, caseId, {
      type: 'arrival',
      occurredOn: '2027-07-01',
      memberIds: [spouse],
    });
    expect(res.status).toBe(201);

    const after = await detail(coordinator, caseId);
    expect(codesOf(after, self)).toEqual(codesOf(before, self));
    expect(after.tasks.filter((t) => t.memberId === self).map((t) => t.dueAt)).toEqual(
      before.tasks.filter((t) => t.memberId === self).map((t) => t.dueAt),
    );
    expect(codesOf(after, spouse).length).toBeGreaterThan(0);
    // 配偶的抵達事件另外產生一筆以戶辦理的轉入申報
    expect(codesOf(after, null)).toEqual(['arr.moving_in', 'arr.moving_in']);
  });

  it('重複的抵達事件被拒絕並指出成員', async () => {
    const { coordinator, assignee } = await world();
    const { caseId, self, spouse } = await familyCase(coordinator, assignee.user.id);
    await recordEvent(coordinator, caseId, {
      type: 'arrival',
      occurredOn: '2027-04-01',
      memberIds: [self],
    });
    const res = await recordEvent(coordinator, caseId, {
      type: 'arrival',
      occurredOn: '2027-05-01',
      memberIds: [spouse, self],
    });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({
      code: ErrorCode.MOBILITY_ARRIVAL_EXISTS,
      params: { memberName: '工程師' },
    });
  });

  it('外派者登錄住址變更：事件建立成功並展開住址變更的待辦', async () => {
    const { coordinator, assignee } = await world();
    const { caseId, self, spouse } = await familyCase(coordinator, assignee.user.id);
    await recordEvent(coordinator, caseId, {
      type: 'arrival',
      occurredOn: '2027-04-01',
      memberIds: [self, spouse],
    });

    const res = await recordEvent(assignee, caseId, {
      type: 'address_change',
      occurredOn: '2027-05-10',
      memberIds: [self, spouse],
    });
    expect(res.status).toBe(201);
    const after = await detail(assignee, caseId);
    const addressTasks = after.tasks.filter((t) => t.eventId === res.body.event.id);
    expect(addressTasks.map((t) => t.step.code).sort()).toEqual([
      'addr.card_update',
      'addr.card_update',
      'addr.notice',
    ]);
  });

  it('外派者不能登錄抵達事件', async () => {
    const { coordinator, assignee } = await world();
    const opened = await openCase(coordinator, assignee.user.id);
    const res = await recordEvent(assignee, opened.id, {
      type: 'arrival',
      occurredOn: '2027-04-01',
      memberIds: [opened.members[0]!.id],
    });
    expect(res.status).toBe(403);
  });

  it('住址變更早於抵達被拒絕；尚未抵達的成員同樣被拒絕', async () => {
    const { coordinator, assignee } = await world();
    const { caseId, self, spouse } = await familyCase(coordinator, assignee.user.id);
    await recordEvent(coordinator, caseId, {
      type: 'arrival',
      occurredOn: '2027-04-01',
      memberIds: [self],
    });

    const early = await recordEvent(coordinator, caseId, {
      type: 'address_change',
      occurredOn: '2027-03-31',
      memberIds: [self],
    });
    expect(early.body.error).toMatchObject({
      code: ErrorCode.MOBILITY_EVENT_BEFORE_ARRIVAL,
      params: { memberName: '工程師' },
    });

    const notArrived = await recordEvent(coordinator, caseId, {
      type: 'address_change',
      occurredOn: '2027-05-01',
      memberIds: [self, spouse],
    });
    expect(notArrived.body.error).toMatchObject({
      code: ErrorCode.MOBILITY_EVENT_BEFORE_ARRIVAL,
      params: { memberName: '配偶' },
    });
  });

  it('發生日沒有生效的版本：拒絕且不新增任何事件或待辦', async () => {
    const { coordinator, assignee } = await world();
    const opened = await openCase(coordinator, assignee.user.id);
    const res = await recordEvent(coordinator, opened.id, {
      type: 'arrival',
      occurredOn: '2026-12-31',
      memberIds: [opened.members[0]!.id],
    });
    expect(res.body.error).toMatchObject({
      code: ErrorCode.MOBILITY_PLAYBOOK_VERSION_NOT_EFFECTIVE,
      params: { date: '2026-12-31' },
    });
    expect(await prisma.mobilityCaseEvent.count()).toBe(0);
    expect(await prisma.mobilityTask.count()).toBe(0);
  });

  it('依發生日選用版本：生效日之後的事件採用新版本', async () => {
    const { coordinator, assignee } = await world();
    const revised = jpPlaybook('2027-07-01');
    revised.steps = revised.steps.filter((s) => s.code !== 'arr.school');
    await seedPlaybook(prisma, revised);
    const { caseId, self, child } = await familyCase(coordinator, assignee.user.id);

    // 子女的入學步驟在舊版存在、新版已刪除：哪一版被採用，從有沒有這筆待辦就看得出來
    await recordEvent(coordinator, caseId, {
      type: 'arrival',
      occurredOn: '2027-06-30',
      memberIds: [self],
    });
    await recordEvent(coordinator, caseId, {
      type: 'arrival',
      occurredOn: '2027-07-01',
      memberIds: [child],
    });
    const after = await detail(coordinator, caseId);
    expect(after.events.map((e) => e.effectiveFrom)).toEqual(['2027-01-01', '2027-07-01']);
    expect(codesOf(after, child)).not.toContain('arr.school');
    expect(codesOf(after, child)).toContain('pre.coe');
  });

  it('延後抵達日：未結束的待辦延後 14 天，已完成的待辦與採用版本不變', async () => {
    const { coordinator, assignee } = await world();
    await seedPlaybook(prisma, jpPlaybook('2027-04-10'));
    const opened = await openCase(coordinator, assignee.user.id);
    const self = opened.members[0]!.id;
    const created = await recordEvent(coordinator, opened.id, {
      type: 'arrival',
      occurredOn: '2027-04-01',
      memberIds: [self],
    });
    const eventId = created.body.event.id;
    const before = await detail(coordinator, opened.id);
    const coe = before.tasks.find((t) => t.step.code === 'pre.coe')!;
    await request(app)
      .post(`/api/mobility/tasks/${coe.id}/actions`)
      .set('Cookie', coordinator.cookie)
      .send({ action: 'complete' });

    const res = await request(app)
      .patch(`/api/mobility/cases/${opened.id}/events/${eventId}`)
      .set('Cookie', coordinator.cookie)
      .send({ occurredOn: '2027-04-15', occurredTime: null });
    expect(res.status).toBe(204);

    const after = await detail(coordinator, opened.id);
    const DAY = 24 * 3600 * 1000;
    for (const task of after.tasks) {
      const old = before.tasks.find((t) => t.id === task.id)!;
      const shift = Date.parse(task.dueAt) - Date.parse(old.dueAt);
      expect(shift).toBe(task.id === coe.id ? 0 : 14 * DAY);
    }
    // 2027-04-15 適用的是 2027-04-10 版，但事件仍採用登錄時的 2027-01-01 版
    expect(after.events[0]!.effectiveFrom).toBe('2027-01-01');
  });

  it('只有承辦人能修正事件', async () => {
    const { coordinator, assignee } = await world();
    const opened = await openCase(coordinator, assignee.user.id);
    const self = opened.members[0]!.id;
    await recordEvent(coordinator, opened.id, {
      type: 'arrival',
      occurredOn: '2027-04-01',
      memberIds: [self],
    });
    const address = await recordEvent(assignee, opened.id, {
      type: 'address_change',
      occurredOn: '2027-05-01',
      memberIds: [self],
    });
    const res = await request(app)
      .patch(`/api/mobility/cases/${opened.id}/events/${address.body.event.id}`)
      .set('Cookie', assignee.cookie)
      .send({ occurredOn: '2027-05-02' });
    expect(res.status).toBe(403);
  });
});

describe('住址變更的取代', () => {
  async function arrivedFamily() {
    const w = await world();
    const { caseId, self, spouse } = await familyCase(w.coordinator, w.assignee.user.id);
    await recordEvent(w.coordinator, caseId, {
      type: 'arrival',
      occurredOn: '2027-04-01',
      memberIds: [self, spouse],
    });
    const first = await recordEvent(w.assignee, caseId, {
      type: 'address_change',
      occurredOn: '2027-05-01',
      memberIds: [self, spouse],
    });
    return { ...w, caseId, self, spouse, firstEventId: first.body.event.id as string };
  }

  it('再次搬家：前一次未完成的待辦標記為已被取代，並產生新的待辦', async () => {
    const { coordinator, assignee, caseId, self, spouse, firstEventId } = await arrivedFamily();
    const second = await recordEvent(assignee, caseId, {
      type: 'address_change',
      occurredOn: '2027-06-01',
      memberIds: [self, spouse],
    });
    expect(second.status).toBe(201);

    const after = await detail(coordinator, caseId);
    const old = after.tasks.filter((t) => t.eventId === firstEventId);
    expect(old.every((t) => t.status === 'superseded')).toBe(true);
    expect(old.every((t) => !t.isOverdue && !t.isWaiting)).toBe(true);
    expect(old[0]!.activities.at(-1)).toMatchObject({
      fromStatus: 'todo',
      toStatus: 'superseded',
    });
    const fresh = after.tasks.filter((t) => t.eventId === second.body.event.id);
    expect(fresh).toHaveLength(3);
    expect(fresh.every((t) => t.status === 'todo')).toBe(true);
  });

  it('已完成的待辦不被取代', async () => {
    const { coordinator, assignee, caseId, self, firstEventId } = await arrivedFamily();
    const first = await detail(coordinator, caseId);
    const notice = first.tasks.find(
      (t) => t.eventId === firstEventId && t.step.code === 'addr.notice',
    )!;
    await request(app)
      .post(`/api/mobility/tasks/${notice.id}/actions`)
      .set('Cookie', assignee.cookie)
      .send({ action: 'complete' });

    await recordEvent(assignee, caseId, {
      type: 'address_change',
      occurredOn: '2027-06-01',
      memberIds: [self],
    });

    const after = await detail(coordinator, caseId);
    expect(after.tasks.find((t) => t.id === notice.id)!.status).toBe('done');
  });

  it('只取代新事件涵蓋的成員：配偶沒有再搬家時，其待辦不受影響', async () => {
    const { coordinator, assignee, caseId, self, spouse, firstEventId } = await arrivedFamily();
    await recordEvent(assignee, caseId, {
      type: 'address_change',
      occurredOn: '2027-06-01',
      memberIds: [self],
    });
    const after = await detail(coordinator, caseId);
    const spouseCard = after.tasks.find(
      (t) => t.eventId === firstEventId && t.memberId === spouse,
    )!;
    expect(spouseCard.status).toBe('todo');
  });
});

describe('案件存取權限', () => {
  it('承辦人讀取他國案件被拒絕', async () => {
    const { admin, coordinator, assignee } = await world();
    const opened = await openCase(admin, assignee.user.id, 'IN');
    const res = await request(app)
      .get(`/api/mobility/cases/${opened.id}`)
      .set('Cookie', coordinator.cookie);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe(ErrorCode.FORBIDDEN);
  });

  it('主管讀取下屬的案件被拒絕，my-case 也拿不到下屬的案件', async () => {
    const { coordinator, manager, assignee } = await world();
    const opened = await openCase(coordinator, assignee.user.id);
    const res = await request(app)
      .get(`/api/mobility/cases/${opened.id}`)
      .set('Cookie', manager.cookie);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe(ErrorCode.FORBIDDEN);

    const mine = await request(app).get('/api/mobility/my-case').set('Cookie', manager.cookie);
    expect(mine.body.case).toBeNull();
  });

  it('外派者本人可檢視自己的案件，但不能以承辦身分處理', async () => {
    const { coordinator, assignee } = await world();
    const opened = await openCase(coordinator, assignee.user.id);
    const mine = await request(app).get('/api/mobility/my-case').set('Cookie', assignee.cookie);
    expect(mine.body.case).toMatchObject({
      id: opened.id,
      viewerIsAssignee: true,
      canCoordinate: false,
    });
  });

  it('承辦人處理自己的案件：不得承辦自己的案件', async () => {
    const { admin, coordinator } = await world();
    const opened = await openCase(admin, coordinator.user.id);
    const res = await request(app)
      .post(`/api/mobility/cases/${opened.id}/members`)
      .set('Cookie', coordinator.cookie)
      .send({ relation: 'spouse', name: '配偶' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe(ErrorCode.MOBILITY_SELF_HANDLING);

    const self = await request(app)
      .post('/api/mobility/cases')
      .set('Cookie', admin.cookie)
      .send({ assigneeId: admin.user.id, hostCountry: 'JP' });
    expect(self.body.error.code).toBe(ErrorCode.MOBILITY_SELF_HANDLING);
  });

  it('沒有承辦權限的使用者讀取總覽被拒絕', async () => {
    const { assignee } = await world();
    const res = await request(app).get('/api/mobility/cases').set('Cookie', assignee.cookie);
    expect(res.status).toBe(403);
  });
});

describe('user-management：外派承辦權限與管理鏈', () => {
  it('外派承辦人可讀案件，但讀不到外派者的出勤與假單', async () => {
    const { coordinator, assignee } = await world();
    const opened = await openCase(coordinator, assignee.user.id);
    expect((await detail(coordinator, opened.id)).id).toBe(opened.id);

    await createAttendanceRecord(prisma, assignee.user.id, '2026-12-01');
    const attendance = await request(app)
      .get(`/api/attendance?userId=${assignee.user.id}&from=2026-12-01&to=2026-12-31`)
      .set('Cookie', coordinator.cookie);
    expect(attendance.status).toBe(403);
    const leaves = await request(app)
      .get(`/api/leaves?userId=${assignee.user.id}`)
      .set('Cookie', coordinator.cookie);
    expect(leaves.status).toBe(403);
  });

  it('主管讀不到下屬的外派案件，但讀取該下屬出勤的權限不變', async () => {
    const { coordinator, manager, assignee } = await world();
    const opened = await openCase(coordinator, assignee.user.id);
    const denied = await request(app)
      .get(`/api/mobility/cases/${opened.id}`)
      .set('Cookie', manager.cookie);
    expect(denied.status).toBe(403);

    await createAttendanceRecord(prisma, assignee.user.id, '2026-12-01');
    const attendance = await request(app)
      .get(`/api/attendance?userId=${assignee.user.id}&from=2026-12-01&to=2026-12-31`)
      .set('Cookie', manager.cookie);
    expect(attendance.status).toBe(200);
  });
});

describe('建立案件時可選的外派者', () => {
  it('承辦人可取得在職使用者的精簡清單；離職者不在其中，也不含信箱等人事資料', async () => {
    const { coordinator, assignee } = await world();
    const resigned = await loginUser(app, prisma, { name: '已離職', status: 'resigned' });

    const res = await request(app)
      .get('/api/mobility/assignable-users')
      .set('Cookie', coordinator.cookie);
    expect(res.status).toBe(200);
    const ids = (res.body.items as { id: string }[]).map((u) => u.id);
    expect(ids).toContain(assignee.user.id);
    expect(ids).not.toContain(resigned.user.id);
    expect(Object.keys(res.body.items[0]).sort()).toEqual(
      ['departmentName', 'employeeNo', 'id', 'name'].sort(),
    );
  });

  it('沒有承辦權限的主管與一般員工不能取得', async () => {
    const { manager, assignee } = await world();
    for (const who of [manager, assignee]) {
      const res = await request(app)
        .get('/api/mobility/assignable-users')
        .set('Cookie', who.cookie);
      expect(res.status).toBe(403);
    }
  });
});
