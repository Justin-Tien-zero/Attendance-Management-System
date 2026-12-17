import type { MobilityCaseDetail } from '@ams/shared';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { OutgoingMail } from '../modules/mail/mail-port';
import { renderTemplate } from '../modules/mail/templates';
import type { MobilityMailTask } from '../modules/mail/templates/types';
import { runMobilityNotify } from '../modules/mobility/notify.job';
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
 * 外派期限通知。
 *
 * 判定時間以參數注入，事件日期固定，才能精確落在「提醒視窗」與「逾期」兩側。
 * 日本案件 2027-03-01 抵達時（日本時間）：
 *   pre.coe       承辦人負責 2026-12-31 到期
 *   pre.visa      本人負責、需先完成 coe，2027-02-15 到期
 *   arr.moving_in 本人負責、以戶辦理，2027-03-15 到期
 */

const { app, prisma, env, mailer } = createTestApp();

beforeEach(async () => {
  await resetDatabase(prisma);
  mailer.clear();
});

afterAll(async () => {
  await closeTestPrisma();
});

type Session = Awaited<ReturnType<typeof loginUser>>;

const at = (iso: string) => new Date(iso);
const run = (now: string) => runMobilityNotify(prisma, env, mailer, at(now));

async function world(assigneeLocale: string | null = null) {
  await seedPlaybook(prisma, jpPlaybook('2026-01-01'));
  await seedPlaybook(prisma, inPlaybook('2026-01-01'));
  const admin = await loginUser(app, prisma, { role: 'admin', name: '管理者' });
  const coordinator = await loginUser(app, prisma, { name: '承辦人' });
  await grantCoordinator(prisma, coordinator.user.id, ['JP']);
  const assignee = await loginUser(app, prisma, {
    name: '工程師',
    ...(assigneeLocale ? { locale: assigneeLocale } : {}),
  });
  return { admin, coordinator, assignee };
}

async function openCase(
  by: Session,
  assigneeId: string,
  arrivedOn: string,
  opts: { hostCountry?: string; spouse?: boolean } = {},
) {
  const opened = await request(app)
    .post('/api/mobility/cases')
    .set('Cookie', by.cookie)
    .send({ assigneeId, hostCountry: opts.hostCountry ?? 'JP' });
  expect(opened.status).toBe(201);
  const caseId = opened.body.case.id as string;
  const memberIds = [opened.body.case.members[0].id as string];
  if (opts.spouse) {
    const spouse = await request(app)
      .post(`/api/mobility/cases/${caseId}/members`)
      .set('Cookie', by.cookie)
      .send({ relation: 'spouse', name: '配偶' });
    memberIds.push(spouse.body.member.id);
  }
  const event = await request(app)
    .post(`/api/mobility/cases/${caseId}/events`)
    .set('Cookie', by.cookie)
    .send({ type: 'arrival', occurredOn: arrivedOn, memberIds });
  expect(event.status).toBe(201);
  return { caseId, eventId: event.body.event.id as string, memberIds };
}

async function taskId(by: Session, caseId: string, code: string) {
  const res = await request(app).get(`/api/mobility/cases/${caseId}`).set('Cookie', by.cookie);
  return (res.body.case as MobilityCaseDetail).tasks.find((t) => t.step.code === code)!.id;
}

function mailsTo(email: string): OutgoingMail[] {
  return mailer.sent.filter((m) => m.to === email);
}

function tasksIn(mail: OutgoingMail): MobilityMailTask[] {
  return (mail.data as { tasks: MobilityMailTask[] }).tasks;
}

describe('期限通知', () => {
  it('逾期通知承辦人：承辦人負責的待辦逾期時，外派者本人不會收到', async () => {
    const { coordinator, assignee } = await world();
    await openCase(coordinator, assignee.user.id, '2027-03-01');

    const result = await run('2027-02-13T00:00:00Z');
    expect(result).toMatchObject({ ran: true, overdue: 1, reminders: 0 });

    const [mail] = mailsTo(coordinator.user.email);
    expect(mail).toMatchObject({ template: 'mobility_task_overdue' });
    expect(tasksIn(mail!).map((t) => t.stepCode)).toEqual(['pre.coe']);
    expect(mailsTo(assignee.user.email)).toEqual([]);
    // 外派案件不是簽核單據，寄送紀錄不關聯單據
    expect(mail!.relatedRequestType).toBeUndefined();
  });

  it('等待中的待辦不提醒；前置完成後提醒外派者，且到期時間以日本時間呈現', async () => {
    const { coordinator, assignee } = await world('ja');
    const { caseId } = await openCase(coordinator, assignee.user.id, '2027-03-01');

    // pre.visa 距到期不足 3 天，但前置的 pre.coe 尚未完成
    await run('2027-02-13T00:00:00Z');
    expect(mailsTo(assignee.user.email)).toEqual([]);

    await request(app)
      .post(`/api/mobility/tasks/${await taskId(coordinator, caseId, 'pre.coe')}/actions`)
      .set('Cookie', coordinator.cookie)
      .send({ action: 'complete' });
    const result = await run('2027-02-13T00:00:00Z');
    expect(result).toMatchObject({ reminders: 1, overdue: 0, mails: 1 });

    const [mail] = mailsTo(assignee.user.email);
    expect(mail).toMatchObject({ template: 'mobility_task_reminder', locale: 'ja' });
    expect(tasksIn(mail!)).toEqual([
      expect.objectContaining({ stepCode: 'pre.visa', hostCountry: 'JP', due: '2027-02-15' }),
    ]);

    // 日文收件者：步驟名稱取手冊的日文文字，到期時間標示日本時間
    const { rendered } = renderTemplate(
      mail!.template,
      mail!.data as never,
      mail!.locale,
      env.DEFAULT_LOCALE,
    );
    expect(rendered.subject).toContain('海外赴任');
    expect(rendered.text).toContain('手続き pre.visa');
    expect(rendered.text).toContain('2027-02-15（日本時間）');
  });

  it('不重複提醒：已提醒過的待辦在下一次檢查時不再寄出', async () => {
    const { coordinator, assignee } = await world();
    const { caseId } = await openCase(coordinator, assignee.user.id, '2027-03-01');
    await request(app)
      .post(`/api/mobility/tasks/${await taskId(coordinator, caseId, 'pre.coe')}/actions`)
      .set('Cookie', coordinator.cookie)
      .send({ action: 'complete' });

    await run('2027-02-13T00:00:00Z');
    expect(mailsTo(assignee.user.email)).toHaveLength(1);

    mailer.clear();
    const again = await run('2027-02-14T00:00:00Z');
    expect(again).toMatchObject({ ran: true, reminders: 0, overdue: 0, mails: 0 });
    expect(mailer.sent).toEqual([]);
  });

  it('延後後重新提醒：抵達日延後使到期時間改變，進入新的提醒視窗後再次提醒', async () => {
    const { coordinator, assignee } = await world();
    const { caseId, eventId } = await openCase(coordinator, assignee.user.id, '2027-03-01');
    await request(app)
      .post(`/api/mobility/tasks/${await taskId(coordinator, caseId, 'pre.coe')}/actions`)
      .set('Cookie', coordinator.cookie)
      .send({ action: 'complete' });
    await run('2027-02-13T00:00:00Z');
    expect(mailsTo(assignee.user.email)).toHaveLength(1);

    // 抵達延後 10 天：pre.visa 改為 2027-02-25 到期
    const moved = await request(app)
      .patch(`/api/mobility/cases/${caseId}/events/${eventId}`)
      .set('Cookie', coordinator.cookie)
      .send({ occurredOn: '2027-03-11' });
    expect(moved.status).toBe(204);

    mailer.clear();
    await run('2027-02-14T00:00:00Z');
    expect(mailer.sent).toEqual([]);

    await run('2027-02-23T00:00:00Z');
    const [mail] = mailsTo(assignee.user.email);
    expect(tasksIn(mail!)).toEqual([
      expect.objectContaining({ stepCode: 'pre.visa', due: '2027-02-25' }),
    ]);
  });

  it('本人負責的待辦逾期時，承辦人與外派者都收到；同一收件者的多筆待辦合併為一封', async () => {
    const { coordinator, assignee } = await world();
    await openCase(coordinator, assignee.user.id, '2027-03-01', { spouse: true });

    // 抵達後 20 天：coe ×2、visa ×2、moving_in ×1 皆已逾期
    const result = await run('2027-03-20T00:00:00Z');
    expect(result.overdue).toBeGreaterThanOrEqual(5);

    const toCoordinator = mailsTo(coordinator.user.email);
    expect(toCoordinator).toHaveLength(1);
    const codes = tasksIn(toCoordinator[0]!).map((t) => t.stepCode);
    expect(codes.filter((c) => c === 'pre.coe')).toHaveLength(2);
    expect(codes).toContain('arr.moving_in');
    // 依到期時間排序
    expect(codes[0]).toBe('pre.coe');

    const toAssignee = mailsTo(assignee.user.email);
    expect(toAssignee).toHaveLength(1);
    expect(toAssignee[0]!.template).toBe('mobility_task_overdue');
    // 外派者只收到自己負責的待辦，承辦人負責的 coe 不在其中
    expect(tasksIn(toAssignee[0]!).map((t) => t.stepCode)).not.toContain('pre.coe');
    expect(tasksIn(toAssignee[0]!).find((t) => t.stepCode === 'arr.moving_in')).toMatchObject({
      memberName: null,
      assigneeName: '工程師',
    });
  });

  it('該國沒有承辦人時通知在職管理者，到期時間以印度時間呈現', async () => {
    const { admin, coordinator, assignee } = await world();
    const resigned = await loginUser(app, prisma, { role: 'admin', status: 'resigned' });
    await openCase(admin, assignee.user.id, '2027-03-01', { hostCountry: 'IN' });

    // Form C：抵達日（未記錄時刻）00:00 印度時間 + 24 小時
    await run('2027-03-05T00:00:00Z');
    const [mail] = mailsTo(admin.user.email);
    expect(tasksIn(mail!).find((t) => t.stepCode === 'in.form_c')).toMatchObject({
      hostCountry: 'IN',
      due: '2027-03-02 00:00',
    });
    expect(mailsTo(coordinator.user.email)).toEqual([]);
    expect(mailsTo(resigned.user.email)).toEqual([]);
  });

  it('已結案的案件不寄出任何通知', async () => {
    const { coordinator, assignee } = await world();
    const { caseId } = await openCase(coordinator, assignee.user.id, '2027-03-01');
    await request(app)
      .patch(`/api/mobility/cases/${caseId}`)
      .set('Cookie', coordinator.cookie)
      .send({ status: 'closed' });

    const result = await run('2027-06-01T00:00:00Z');
    expect(result).toMatchObject({ ran: true, reminders: 0, overdue: 0, mails: 0 });
    expect(mailer.sent).toEqual([]);
  });

  it('管理者可手動觸發一次判定；其他人不行', async () => {
    const { admin, coordinator } = await world();
    const denied = await request(app)
      .post('/api/mobility/notifications/run')
      .set('Cookie', coordinator.cookie);
    expect(denied.status).toBe(403);

    const res = await request(app)
      .post('/api/mobility/notifications/run')
      .set('Cookie', admin.cookie);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ran: true, mails: 0 });
  });
});
