import {
  type Locale,
  MOBILITY_OPEN_TASK_STATUSES,
  MOBILITY_REMINDER_LEAD_DAYS,
  MOBILITY_SATISFIED_TASK_STATUSES,
  MobilityCaseStatus,
  type MobilityCountry,
  MobilityStepOwner,
  MobilityTaskStatus,
  type MobilityStepText,
  Role,
  UserStatus,
} from '@ams/shared';
import { Prisma, type PrismaClient } from '@prisma/client';
import cron from 'node-cron';
import type { Env } from '../../config/env';
import type { Logger } from '../../lib/logger';
import { dispatch } from '../mail/dispatch';
import type { MailPort } from '../mail/mail-port';
import type { MobilityMailTask } from '../mail/templates/types';
import { formatHostDue, hostTimezoneOf } from './host-time';

/**
 * 外派待辦的期限通知：到期前提醒與逾期通知。
 *
 * 去重靠「已通知的到期時間」而非布林旗標：`reminder_sent_for = due_at` 表示已對這個
 * 到期時間點提醒過。事件修正改變 due_at 後兩者不再相等，待辦自然重新進入判定，
 * 修正的程式不需要記得清除旗標。
 *
 * 去重欄位在交易中寫入，提交後才把郵件交給背景寄送。寄送失敗留在寄送紀錄、可由管理者重送，
 * 不會因此每小時重寄一次。
 */

/** 諮詢鎖的識別碼。與額度維護作業（728_301）不同，兩個作業可以同時執行。 */
const ADVISORY_LOCK_KEY = 728_302;
const DAY_MS = 24 * 3600 * 1000;
const OPEN = [...MOBILITY_OPEN_TASK_STATUSES];
const SATISFIED = new Set<string>(MOBILITY_SATISFIED_TASK_STATUSES);

export interface MobilityNotifyResult {
  ran: boolean;
  /** 本次標記為已提醒的待辦數 */
  reminders: number;
  /** 本次標記為已通知逾期的待辦數 */
  overdue: number;
  /** 寄出的郵件數（依收件者合併後） */
  mails: number;
}

interface Recipient {
  id: string;
  name: string;
  email: string;
  locale: string | null;
}

type Kind = 'mobility_task_reminder' | 'mobility_task_overdue';

/** 依收件者與通知種類合併：同一次檢查中，每人每種通知最多一封。 */
class Outbox {
  private readonly groups = new Map<
    string,
    { kind: Kind; to: Recipient; tasks: (MobilityMailTask & { dueAt: Date })[] }
  >();

  add(kind: Kind, to: Recipient, task: MobilityMailTask & { dueAt: Date }): void {
    const key = `${kind}:${to.id}`;
    const group = this.groups.get(key) ?? { kind, to, tasks: [] };
    group.tasks.push(task);
    this.groups.set(key, group);
  }

  flush(mailer: MailPort): number {
    for (const { kind, to, tasks } of this.groups.values()) {
      tasks.sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());
      dispatch(mailer, {
        to: to.email,
        locale: to.locale as Locale | null,
        template: kind,
        data: {
          recipientName: to.name,
          // dueAt 只用來排序，不進 payload
          tasks: tasks.map(({ dueAt: _dueAt, ...task }) => task),
        },
      });
    }
    return this.groups.size;
  }
}

const recipientSelect = { id: true, name: true, email: true, locale: true } as const;

export async function runMobilityNotify(
  prisma: PrismaClient,
  env: Env,
  mailer: MailPort,
  now: Date = new Date(),
): Promise<MobilityNotifyResult> {
  const reminderHorizon = new Date(now.getTime() + MOBILITY_REMINDER_LEAD_DAYS * DAY_MS);

  const outbox = await prisma.$transaction(
    async (tx) => {
      const [{ locked }]: { locked: boolean }[] = await tx.$queryRaw`
        SELECT pg_try_advisory_xact_lock(${ADVISORY_LOCK_KEY}) AS locked
      `;
      if (!locked) return null;

      // 候選：進行中案件裡、未結束且到期時間落在提醒視窗內或已逾期的待辦。
      // 已被取代、已完成、不適用都不是未結束狀態，自然排除。
      const tasks = await tx.mobilityTask.findMany({
        where: {
          status: { in: OPEN },
          dueAt: { lte: reminderHorizon },
          case: { status: MobilityCaseStatus.ACTIVE },
        },
        include: {
          stepTemplate: { select: { code: true, owner: true, offsetUnit: true, texts: true } },
          member: { select: { name: true } },
          dependencies: { select: { dependsOn: { select: { status: true } } } },
          case: {
            select: {
              id: true,
              hostCountry: true,
              assignee: { select: { ...recipientSelect, status: true } },
            },
          },
        },
      });

      const reminderIds: string[] = [];
      const overdueIds: string[] = [];
      const box = new Outbox();
      const coordinatorsOf = await loadOverdueRecipients(
        tx,
        tasks.filter((t) => isOverdueCandidate(t, now)).map((t) => t.case.hostCountry),
      );

      for (const task of tasks) {
        const { assignee } = task.case;
        const assigneeActive = assignee.status === UserStatus.ACTIVE;
        const ownedByAssignee = task.stepTemplate.owner === MobilityStepOwner.ASSIGNEE;
        const mail = toMailTask(task, env);

        if (isOverdueCandidate(task, now)) {
          overdueIds.push(task.id);
          for (const to of coordinatorsOf(task.case.hostCountry, assignee.id)) {
            box.add('mobility_task_overdue', to, mail);
          }
          if (ownedByAssignee && assigneeActive) box.add('mobility_task_overdue', assignee, mail);
          continue;
        }

        const waiting = task.dependencies.some((d) => !SATISFIED.has(d.dependsOn.status));
        const remind =
          ownedByAssignee &&
          task.status !== MobilityTaskStatus.BLOCKED &&
          !waiting &&
          task.dueAt.getTime() > now.getTime() &&
          !sameInstant(task.reminderSentFor, task.dueAt);
        if (remind) {
          reminderIds.push(task.id);
          if (assigneeActive) box.add('mobility_task_reminder', assignee, mail);
        }
      }

      // 以資料庫中的 due_at 寫入去重欄位：一次更新，不逐筆查詢
      if (reminderIds.length > 0) {
        await tx.$executeRaw`
          UPDATE mobility_tasks SET reminder_sent_for = due_at
          WHERE id IN (${Prisma.join(reminderIds.map((id) => Prisma.sql`${id}::uuid`))})
        `;
      }
      if (overdueIds.length > 0) {
        await tx.$executeRaw`
          UPDATE mobility_tasks SET overdue_notified_for = due_at
          WHERE id IN (${Prisma.join(overdueIds.map((id) => Prisma.sql`${id}::uuid`))})
        `;
      }
      return { box, reminders: reminderIds.length, overdue: overdueIds.length };
    },
    { timeout: 60_000 },
  );

  if (!outbox) return { ran: false, reminders: 0, overdue: 0, mails: 0 };
  const mails = outbox.box.flush(mailer);
  return { ran: true, reminders: outbox.reminders, overdue: outbox.overdue, mails };
}

function sameInstant(a: Date | null, b: Date): boolean {
  return a !== null && a.getTime() === b.getTime();
}

function isOverdueCandidate(
  task: { dueAt: Date; overdueNotifiedFor: Date | null },
  now: Date,
): boolean {
  return now.getTime() > task.dueAt.getTime() && !sameInstant(task.overdueNotifiedFor, task.dueAt);
}

type Tx = Prisma.TransactionClient;

/**
 * 逾期通知的收件者：該國在職的承辦人，排除外派者本人；
 * 沒有任何一位時改為所有在職的管理者（同樣排除本人）。
 */
async function loadOverdueRecipients(
  tx: Tx,
  countries: string[],
): Promise<(country: string, assigneeId: string) => Recipient[]> {
  if (countries.length === 0) return () => [];
  const [grants, admins] = await Promise.all([
    tx.mobilityCoordinatorCountry.findMany({
      where: { countryCode: { in: [...new Set(countries)] }, user: { status: UserStatus.ACTIVE } },
      select: { countryCode: true, user: { select: recipientSelect } },
    }),
    tx.user.findMany({
      where: { role: Role.ADMIN, status: UserStatus.ACTIVE },
      select: recipientSelect,
    }),
  ]);

  return (country, assigneeId) => {
    const coordinators = grants
      .filter((g) => g.countryCode === country && g.user.id !== assigneeId)
      .map((g) => g.user);
    return coordinators.length > 0 ? coordinators : admins.filter((a) => a.id !== assigneeId);
  };
}

function toMailTask(
  task: {
    dueAt: Date;
    stepTemplate: { code: string; offsetUnit: string; texts: unknown };
    member: { name: string } | null;
    case: { id: string; hostCountry: string; assignee: { name: string } };
  },
  env: Env,
): MobilityMailTask & { dueAt: Date } {
  const texts = task.stepTemplate.texts as Partial<Record<Locale, MobilityStepText>>;
  const titles: Partial<Record<Locale, string>> = {};
  for (const [locale, text] of Object.entries(texts) as [Locale, MobilityStepText | undefined][]) {
    if (text?.title) titles[locale] = text.title;
  }
  return {
    stepCode: task.stepTemplate.code,
    titles,
    assigneeName: task.case.assignee.name,
    memberName: task.member?.name ?? null,
    hostCountry: task.case.hostCountry as MobilityCountry,
    due: formatHostDue(
      task.dueAt,
      task.stepTemplate.offsetUnit,
      hostTimezoneOf(task.case.hostCountry),
    ),
    caseUrl: `${env.APP_BASE_URL}/mobility/cases/${task.case.id}`,
    dueAt: task.dueAt,
  };
}

/** 依環境變數的 cron 排程啟動作業。回傳停止函式。 */
export function scheduleMobilityNotify(
  prisma: PrismaClient,
  env: Env,
  mailer: MailPort,
  logger: Logger,
): () => void {
  if (!env.SCHEDULER_ENABLED) {
    logger.info('排程器已停用，外派期限通知不會自動執行');
    return () => {};
  }

  const task = cron.schedule(
    env.MOBILITY_NOTIFY_CRON,
    async () => {
      try {
        const result = await runMobilityNotify(prisma, env, mailer);
        logger.info(result, '外派期限通知完成');
      } catch (error) {
        logger.error({ err: error }, '外派期限通知失敗');
      }
    },
    { timezone: env.APP_TIMEZONE },
  );

  logger.info({ cron: env.MOBILITY_NOTIFY_CRON }, '外派期限通知已排程');
  return () => {
    task.stop();
  };
}
