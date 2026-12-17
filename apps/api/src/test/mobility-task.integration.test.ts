import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ErrorCode, type MobilityCaseDetail, type MobilityCaseSummary } from '@ams/shared';
import type { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays, toBusinessDate } from '../lib/datetime';
import { listCases } from '../modules/mobility/query.service';
import { createTestApp } from './app-fixture';
import { closeTestPrisma, resetDatabase } from './db';
import {
  grantCoordinator,
  inPlaybook,
  jpPlaybook,
  loginUser,
  seedPlaybook,
} from './mobility-fixture';

/**
 * 外派待辦：狀態與處理、證明文件、案件總覽。
 *
 * 手冊於 2026-01-01 生效，事件日期由今天往回推，才能造出逾期與即將到期的待辦。
 */

const { app, prisma, env } = createTestApp();
const TODAY = toBusinessDate(new Date());
const PNG = Buffer.from('89504e470d0a1a0a', 'hex');

beforeEach(async () => {
  await resetDatabase(prisma);
});

afterAll(async () => {
  await closeTestPrisma();
});

type Session = Awaited<ReturnType<typeof loginUser>>;

async function world() {
  await seedPlaybook(prisma, jpPlaybook('2026-01-01'));
  await seedPlaybook(prisma, inPlaybook('2026-01-01'));
  const admin = await loginUser(app, prisma, { role: 'admin' });
  const coordinator = await loginUser(app, prisma, { name: '承辦人' });
  await grantCoordinator(prisma, coordinator.user.id, ['JP']);
  const manager = await loginUser(app, prisma, { name: '主管' });
  const assignee = await loginUser(app, prisma, { name: '工程師', managerId: manager.user.id });
  return { admin, coordinator, manager, assignee };
}

/** 開案、加入配偶，並登錄兩人於 arrivedOn 抵達。 */
async function arrivedCase(by: Session, assigneeId: string, arrivedOn: string, hostCountry = 'JP') {
  const opened = await request(app)
    .post('/api/mobility/cases')
    .set('Cookie', by.cookie)
    .send({ assigneeId, hostCountry });
  const caseId = opened.body.case.id as string;
  const self = opened.body.case.members[0].id as string;
  const spouse = (
    await request(app)
      .post(`/api/mobility/cases/${caseId}/members`)
      .set('Cookie', by.cookie)
      .send({ relation: 'spouse', name: '配偶' })
  ).body.member.id as string;
  const event = await request(app)
    .post(`/api/mobility/cases/${caseId}/events`)
    .set('Cookie', by.cookie)
    .send({ type: 'arrival', occurredOn: arrivedOn, memberIds: [self, spouse] });
  expect(event.status).toBe(201);
  return { caseId, self, spouse };
}

async function detail(by: Session, caseId: string) {
  return (await request(app).get(`/api/mobility/cases/${caseId}`).set('Cookie', by.cookie)).body
    .case as MobilityCaseDetail;
}

function find(c: MobilityCaseDetail, code: string, memberId?: string) {
  return c.tasks.find((t) => t.step.code === code && (!memberId || t.memberId === memberId))!;
}

function act(by: Session, taskId: string, action: string, reason?: string) {
  return request(app)
    .post(`/api/mobility/tasks/${taskId}/actions`)
    .set('Cookie', by.cookie)
    .send({ action, ...(reason ? { reason } : {}) });
}

function upload(by: Session, taskId: string, fileName = '在留卡.png') {
  return request(app)
    .post(`/api/mobility/tasks/${taskId}/evidence`)
    .set('Cookie', by.cookie)
    .attach('file', PNG, { filename: fileName, contentType: 'image/png' });
}

describe('待辦狀態與處理', () => {
  it('外派者完成自己的待辦：記錄完成者與時間', async () => {
    const { coordinator, assignee } = await world();
    const { caseId, self } = await arrivedCase(coordinator, assignee.user.id, addDays(TODAY, 30));
    const bank = find(await detail(coordinator, caseId), 'arr.self_bank', self);

    const res = await act(assignee, bank.id, 'complete');
    expect(res.status).toBe(204);

    const done = find(await detail(assignee, caseId), 'arr.self_bank', self);
    expect(done.status).toBe('done');
    expect(done.completedBy?.id).toBe(assignee.user.id);
    expect(done.completedAt).not.toBeNull();
    expect(done.activities.at(-1)).toMatchObject({ fromStatus: 'todo', toStatus: 'done' });
  });

  it('外派者完成承辦人負責的待辦：權限不足', async () => {
    const { coordinator, assignee } = await world();
    const { caseId, self } = await arrivedCase(coordinator, assignee.user.id, addDays(TODAY, 90));
    const coe = find(await detail(coordinator, caseId), 'pre.coe', self);

    const res = await act(assignee, coe.id, 'complete');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe(ErrorCode.FORBIDDEN);
  });

  it('缺少證明文件：需要證明的步驟無法完成', async () => {
    const { coordinator, assignee } = await world();
    const { caseId, self } = await arrivedCase(coordinator, assignee.user.id, addDays(TODAY, 90));
    const c = await detail(coordinator, caseId);
    await act(coordinator, find(c, 'pre.coe', self).id, 'complete');

    const res = await act(assignee, find(c, 'pre.visa', self).id, 'complete');
    expect(res.body.error.code).toBe(ErrorCode.MOBILITY_TASK_EVIDENCE_REQUIRED);
  });

  it('前置待辦未完成：拒絕完成；前置標記不適用後即可完成', async () => {
    const { coordinator, assignee } = await world();
    const { caseId, spouse } = await arrivedCase(coordinator, assignee.user.id, addDays(TODAY, 30));
    const c = await detail(coordinator, caseId);
    const insurance = find(c, 'arr.spouse_insurance', spouse);

    const blocked = await act(assignee, insurance.id, 'complete');
    expect(blocked.body.error.code).toBe(ErrorCode.MOBILITY_TASK_PREREQUISITE_PENDING);

    await act(coordinator, find(c, 'arr.moving_in').id, 'not_applicable');
    expect(find(await detail(coordinator, caseId), 'arr.spouse_insurance').isWaiting).toBe(false);
    expect((await act(assignee, insurance.id, 'complete')).status).toBe(204);
  });

  it('等待中不是卡關：呈現為等待中，且不計入卡關', async () => {
    const { coordinator, assignee } = await world();
    const { caseId, spouse } = await arrivedCase(coordinator, assignee.user.id, addDays(TODAY, 30));
    const c = await detail(coordinator, caseId);
    const insurance = find(c, 'arr.spouse_insurance', spouse);
    expect(insurance).toMatchObject({ status: 'todo', isWaiting: true });
    expect(c.counts.blocked).toBe(0);

    const list = await request(app)
      .get('/api/mobility/cases?blocked=true')
      .set('Cookie', coordinator.cookie);
    expect(list.body.items).toEqual([]);
  });

  it('卡關須填原因', async () => {
    const { coordinator, assignee } = await world();
    const { caseId, self } = await arrivedCase(coordinator, assignee.user.id, addDays(TODAY, 30));
    const bank = find(await detail(coordinator, caseId), 'arr.self_bank', self);
    const res = await act(coordinator, bank.id, 'block');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ErrorCode.VALIDATION_FAILED);
  });

  it('卡關仍可逾期：同時呈現為卡關與逾期；解除卡關後回到待處理並清除原因', async () => {
    const { coordinator, assignee } = await world();
    const { caseId, self } = await arrivedCase(coordinator, assignee.user.id, addDays(TODAY, -60));
    const bank = find(await detail(coordinator, caseId), 'arr.self_bank', self);

    expect((await act(coordinator, bank.id, 'block', '等待銀行開戶預約')).status).toBe(204);
    const blocked = find(await detail(coordinator, caseId), 'arr.self_bank', self);
    expect(blocked).toMatchObject({
      status: 'blocked',
      isOverdue: true,
      blockedReason: '等待銀行開戶預約',
    });
    expect(blocked.activities.at(-1)).toMatchObject({ reason: '等待銀行開戶預約' });

    await act(coordinator, bank.id, 'unblock');
    expect(find(await detail(coordinator, caseId), 'arr.self_bank', self)).toMatchObject({
      status: 'todo',
      blockedReason: null,
    });
  });

  it('外派者標記不適用：權限不足', async () => {
    const { coordinator, assignee } = await world();
    const { caseId, self } = await arrivedCase(coordinator, assignee.user.id, addDays(TODAY, 30));
    const bank = find(await detail(coordinator, caseId), 'arr.self_bank', self);
    const res = await act(assignee, bank.id, 'not_applicable');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe(ErrorCode.FORBIDDEN);
  });

  it('已被取代的待辦拒絕任何動作', async () => {
    const { coordinator, assignee } = await world();
    const { caseId, self } = await arrivedCase(coordinator, assignee.user.id, addDays(TODAY, -60));
    const move = (occurredOn: string) =>
      request(app)
        .post(`/api/mobility/cases/${caseId}/events`)
        .set('Cookie', assignee.cookie)
        .send({ type: 'address_change', occurredOn, memberIds: [self] });
    const first = await move(addDays(TODAY, -30));
    await move(addDays(TODAY, -10));

    const old = (await detail(coordinator, caseId)).tasks.find(
      (t) => t.eventId === first.body.event.id,
    )!;
    expect(old.status).toBe('superseded');
    for (const action of ['complete', 'reopen', 'not_applicable']) {
      const res = await act(coordinator, old.id, action);
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe(ErrorCode.MOBILITY_TASK_CLOSED);
    }
  });

  it('對未卡關的待辦解除卡關：狀態轉換不合法', async () => {
    const { coordinator, assignee } = await world();
    const { caseId, self } = await arrivedCase(coordinator, assignee.user.id, addDays(TODAY, 30));
    const bank = find(await detail(coordinator, caseId), 'arr.self_bank', self);
    const res = await act(coordinator, bank.id, 'unblock');
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe(ErrorCode.MOBILITY_TASK_INVALID_TRANSITION);
  });

  it('承辦人重新開啟已完成的待辦：清除完成者', async () => {
    const { coordinator, assignee } = await world();
    const { caseId, self } = await arrivedCase(coordinator, assignee.user.id, addDays(TODAY, 30));
    const bank = find(await detail(coordinator, caseId), 'arr.self_bank', self);
    await act(assignee, bank.id, 'complete');
    expect((await act(assignee, bank.id, 'reopen')).status).toBe(403);

    await act(coordinator, bank.id, 'reopen');
    expect(find(await detail(coordinator, caseId), 'arr.self_bank', self)).toMatchObject({
      status: 'todo',
      completedAt: null,
      completedBy: null,
    });
  });

  it('已結案的案件不能變更待辦', async () => {
    const { coordinator, assignee } = await world();
    const { caseId, self } = await arrivedCase(coordinator, assignee.user.id, addDays(TODAY, 30));
    const bank = find(await detail(coordinator, caseId), 'arr.self_bank', self);
    await request(app)
      .patch(`/api/mobility/cases/${caseId}`)
      .set('Cookie', coordinator.cookie)
      .send({ status: 'closed' });
    const res = await act(assignee, bank.id, 'complete');
    expect(res.body.error.code).toBe(ErrorCode.MOBILITY_CASE_CLOSED);
  });
});

describe('證明文件', () => {
  const evidenceDir = () => join(env.UPLOAD_DIR, 'mobility');

  it('上傳證明後，需要證明的待辦可被標記完成', async () => {
    const { coordinator, assignee } = await world();
    const { caseId, self } = await arrivedCase(coordinator, assignee.user.id, addDays(TODAY, 90));
    const c = await detail(coordinator, caseId);
    await act(coordinator, find(c, 'pre.coe', self).id, 'complete');
    const visa = find(c, 'pre.visa', self);

    const uploaded = await upload(assignee, visa.id);
    expect(uploaded.status).toBe(201);
    expect(uploaded.body.evidence.fileName).toBe('在留卡.png');
    expect((await act(assignee, visa.id, 'complete')).status).toBe(204);

    const after = find(await detail(assignee, caseId), 'pre.visa', self);
    expect(after.evidence).toEqual([
      expect.objectContaining({ fileName: '在留卡.png', mimeType: 'image/png' }),
    ]);
    const stored = await prisma.mobilityEvidence.findFirstOrThrow();
    expect(existsSync(join(evidenceDir(), stored.storedName))).toBe(true);
  });

  it('外派者與承辦人可以下載；主管不行，換走假單附件的下載途徑也拿不到', async () => {
    const { coordinator, manager, assignee } = await world();
    const { caseId, self } = await arrivedCase(coordinator, assignee.user.id, addDays(TODAY, 30));
    const bank = find(await detail(coordinator, caseId), 'arr.self_bank', self);
    const id = (await upload(assignee, bank.id)).body.evidence.id as string;

    for (const who of [assignee, coordinator]) {
      const res = await request(app).get(`/api/mobility/evidence/${id}`).set('Cookie', who.cookie);
      expect(res.status).toBe(200);
    }

    const denied = await request(app)
      .get(`/api/mobility/evidence/${id}`)
      .set('Cookie', manager.cookie);
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe(ErrorCode.FORBIDDEN);

    const sideDoor = await request(app).get(`/api/attachments/${id}`).set('Cookie', manager.cookie);
    expect(sideDoor.status).toBe(404);
  });

  it('沒有權限的上傳被拒絕，且檔案不留在磁碟上', async () => {
    const { coordinator, manager, assignee } = await world();
    const { caseId, self } = await arrivedCase(coordinator, assignee.user.id, addDays(TODAY, 30));
    const bank = find(await detail(coordinator, caseId), 'arr.self_bank', self);
    const before = readdirSync(evidenceDir()).length;

    const res = await upload(manager, bank.id);
    expect(res.status).toBe(403);
    expect(readdirSync(evidenceDir()).length).toBe(before);
    expect(await prisma.mobilityEvidence.count()).toBe(0);
  });

  it('不允許的檔案類型被拒絕', async () => {
    const { coordinator, assignee } = await world();
    const { caseId, self } = await arrivedCase(coordinator, assignee.user.id, addDays(TODAY, 30));
    const bank = find(await detail(coordinator, caseId), 'arr.self_bank', self);
    const res = await request(app)
      .post(`/api/mobility/tasks/${bank.id}/evidence`)
      .set('Cookie', assignee.cookie)
      .attach('file', Buffer.from('MZ'), {
        filename: 'a.exe',
        contentType: 'application/x-msdownload',
      });
    expect(res.body.error.code).toBe(ErrorCode.ATTACHMENT_TYPE_NOT_ALLOWED);
  });
});

describe('案件總覽', () => {
  async function overview(by: Session, qs = '') {
    const res = await request(app).get(`/api/mobility/cases${qs}`).set('Cookie', by.cookie);
    expect(res.status).toBe(200);
    return res.body.items as MobilityCaseSummary[];
  }

  it('篩選有逾期的案件：只列出至少有一筆逾期待辦者，並依最早到期排序', async () => {
    const { coordinator, assignee } = await world();
    const other = await loginUser(app, prisma, { name: '另一位' });
    await arrivedCase(coordinator, assignee.user.id, addDays(TODAY, -60));
    await arrivedCase(coordinator, other.user.id, addDays(TODAY, 120));

    const all = await overview(coordinator);
    expect(all.map((c) => c.assignee.name)).toEqual(['工程師', '另一位']);
    expect(all[0]!.counts.overdue).toBeGreaterThan(0);
    expect(all[1]!.counts.overdue).toBe(0);

    const overdue = await overview(coordinator, '?overdue=true');
    expect(overdue.map((c) => c.assignee.name)).toEqual(['工程師']);
  });

  it('即將到期：7 天內到期且未逾期', async () => {
    const { coordinator, assignee } = await world();
    // 抵達後 14 日的步驟於 4 天後到期
    await arrivedCase(coordinator, assignee.user.id, addDays(TODAY, -10));
    const [summary] = await overview(coordinator, '?dueSoon=true');
    expect(summary!.counts.dueSoon).toBeGreaterThan(0);
  });

  it('總覽不含他國案件', async () => {
    const { admin, coordinator, assignee } = await world();
    await arrivedCase(admin, assignee.user.id, addDays(TODAY, 30), 'IN');
    expect(await overview(coordinator)).toEqual([]);
    expect(await overview(admin)).toHaveLength(1);
  });

  it('已被取代的待辦不計入：唯一的逾期待辦被取代後，案件不再出現在逾期篩選中', async () => {
    const { admin, assignee } = await world();
    const created = await request(app)
      .post('/api/mobility/cases')
      .set('Cookie', admin.cookie)
      .send({ assigneeId: assignee.user.id, hostCountry: 'IN' });
    const caseId = created.body.case.id as string;
    const self = created.body.case.members[0].id as string;
    const event = (occurredOn: string, type: string) =>
      request(app)
        .post(`/api/mobility/cases/${caseId}/events`)
        .set('Cookie', admin.cookie)
        .send({ type, occurredOn, memberIds: [self] });
    await event(addDays(TODAY, -60), 'arrival');
    // 抵達的待辦都先處理掉，只留下住址變更的 Form C（24 小時，已逾期）
    for (const task of (await detail(admin, caseId)).tasks) {
      await request(app)
        .post(`/api/mobility/tasks/${task.id}/actions`)
        .set('Cookie', admin.cookie)
        .send({ action: 'not_applicable' });
    }
    await event(addDays(TODAY, -5), 'address_change');
    expect((await overview(admin, '?overdue=true')).map((c) => c.id)).toEqual([caseId]);

    // 再次搬家：舊的 Form C 被取代；新的 Form C 在 24 小時內到期，尚未逾期
    await event(TODAY, 'address_change');
    const after = await overview(admin, '?overdue=true');
    expect(after).toEqual([]);
  });

  it('總覽的查詢次數不隨案件數增加', async () => {
    const { admin, coordinator } = await world();
    const actor = { userId: admin.user.id, role: 'admin' as const };

    const counting = () => {
      let count = 0;
      const client = prisma.$extends({
        query: {
          async $allOperations({ query, args }) {
            count += 1;
            return query(args);
          },
        },
      });
      return { client: client as unknown as PrismaClient, reads: () => count };
    };

    const someone = await loginUser(app, prisma);
    await arrivedCase(coordinator, someone.user.id, addDays(TODAY, 30));
    const small = counting();
    await listCases(small.client, actor, {});
    const baseline = small.reads();

    for (let i = 0; i < 5; i += 1) {
      const user = await loginUser(app, prisma);
      await arrivedCase(coordinator, user.user.id, addDays(TODAY, 30 + i));
    }
    const large = counting();
    const items = await listCases(large.client, actor, {});
    expect(items).toHaveLength(6);
    expect(large.reads()).toBe(baseline);
    // 案件一次、待辦聚合一次（管理者的承辦國家不需查詢）
    expect(baseline).toBe(2);
  });
});
