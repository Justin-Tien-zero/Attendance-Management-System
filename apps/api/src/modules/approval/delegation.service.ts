import { DeputyStatus, RequestStatus } from '@ams/shared';
import type { PrismaClient } from '@prisma/client';
import type { PrismaTransaction } from '../../lib/prisma';

type Db = PrismaClient | PrismaTransaction;

/**
 * 代理簽核的推導。
 *
 * 不做資料轉移：一筆待簽關卡若其簽核人此刻正處於「已核准且代理人已接受」
 * 的假期中，該關卡同時對代理人開放。假期結束、假單取消都不需要任何回退作業，
 * 查詢當下自然回歸原簽核人。
 */

/** 某位簽核人此刻的代理人（若正在假期中且代理已接受）。 */
export async function currentDeputyOf(
  db: Db,
  approverId: string,
  now: Date = new Date(),
): Promise<string | null> {
  const leave = await db.leaveRequest.findFirst({
    where: {
      userId: approverId,
      status: RequestStatus.APPROVED,
      deputyStatus: DeputyStatus.ACCEPTED,
      startAt: { lte: now },
      endAt: { gt: now },
    },
    select: { deputyId: true },
  });
  return leave?.deputyId ?? null;
}

/** 某位使用者此刻代理的所有原簽核人（可能同時代理多人）。 */
export async function principalsDelegatingTo(
  db: Db,
  deputyId: string,
  now: Date = new Date(),
): Promise<string[]> {
  const leaves = await db.leaveRequest.findMany({
    where: {
      deputyId,
      status: RequestStatus.APPROVED,
      deputyStatus: DeputyStatus.ACCEPTED,
      startAt: { lte: now },
      endAt: { gt: now },
    },
    select: { userId: true },
  });
  return [...new Set(leaves.map((l) => l.userId))];
}

/**
 * 判斷 actor 是否可對某關卡簽核，並回傳「以誰的身分」。
 *
 * 原簽核人本人一律可以；代理人只在假期中且非該單據的申請人時可以
 * （代理人不得代簽自己提出的單據）。
 */
export async function resolveActingCapacity(
  db: Db,
  actorId: string,
  step: { approverId: string; requestType: string; requestId: string },
  now: Date = new Date(),
): Promise<{ allowed: boolean; onBehalfOf: string | null }> {
  if (actorId === step.approverId) return { allowed: true, onBehalfOf: null };

  const deputy = await currentDeputyOf(db, step.approverId, now);
  if (deputy !== actorId) return { allowed: false, onBehalfOf: null };

  const requesterId = await requesterOf(db, step.requestType, step.requestId);
  if (requesterId === actorId) return { allowed: false, onBehalfOf: null };

  return { allowed: true, onBehalfOf: step.approverId };
}

export async function requesterOf(
  db: Db,
  requestType: string,
  requestId: string,
): Promise<string | null> {
  if (requestType === 'leave') {
    const r = await db.leaveRequest.findUnique({
      where: { id: requestId },
      select: { userId: true },
    });
    return r?.userId ?? null;
  }
  const r = await db.overtimeRequest.findUnique({
    where: { id: requestId },
    select: { userId: true },
  });
  return r?.userId ?? null;
}
