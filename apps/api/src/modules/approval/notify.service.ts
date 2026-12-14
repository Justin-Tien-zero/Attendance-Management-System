import { dispatch } from '../mail/dispatch';
import { RequestStatus, RequestType, type Locale } from '@ams/shared';
import type { PrismaClient } from '@prisma/client';
import type { Env } from '../../config/env';
import { assertNever } from '../../lib/exhaustive';
import { formatDateTime, formatMinutes } from '../../lib/datetime';
import type { MailPort } from '../mail/mail-port';
import { leaveTypeDisplayName } from '../mail/templates/leave-type-names';
import type { ActResult } from './approval.service';

/**
 * 簽核相關通知。
 *
 * 一律在交易提交之後呼叫：寄信失敗不得影響已成立的簽核結果。
 */

interface RequestSummary {
  requesterId: string;
  requesterName: string;
  requesterEmail: string;
  requesterLocale: Locale;
  /** 僅請假單有值。名稱要依收件者語系決定，所以這裡只帶代碼與自訂名稱 */
  leaveType: { code: string; customName: string | null } | null;
  startAt: Date;
  endAt: Date;
  minutes: number;
  url: string;
}

async function summarize(
  prisma: PrismaClient,
  env: Env,
  requestType: RequestType,
  requestId: string,
): Promise<RequestSummary | null> {
  switch (requestType) {
    case RequestType.LEAVE: {
      const r = await prisma.leaveRequest.findUnique({
        where: { id: requestId },
        include: { user: true, leaveType: { select: { code: true, customName: true } } },
      });
      if (!r) return null;
      return {
        requesterId: r.userId,
        requesterName: r.user.name,
        requesterEmail: r.user.email,
        requesterLocale: r.user.locale as Locale,
        leaveType: r.leaveType,
        startAt: r.startAt,
        endAt: r.endAt,
        minutes: r.totalMinutes,
        url: env.APP_BASE_URL + '/leaves/' + r.id,
      };
    }
    case RequestType.OVERTIME: {
      const r = await prisma.overtimeRequest.findUnique({
        where: { id: requestId },
        include: { user: true },
      });
      if (!r) return null;
      return {
        requesterId: r.userId,
        requesterName: r.user.name,
        requesterEmail: r.user.email,
        requesterLocale: r.user.locale as Locale,
        leaveType: null,
        startAt: r.startAt,
        endAt: r.endAt,
        minutes: r.approvedMinutes ?? r.requestedMinutes,
        url: env.APP_BASE_URL + '/overtimes/' + r.id,
      };
    }
    case RequestType.MISSING_PUNCH: {
      const r = await prisma.missingPunchRequest.findUnique({
        where: { id: requestId },
        include: { user: true },
      });
      if (!r) return null;
      // 補卡沒有期間與時數：起訖都以補登的時間點表示，收件者看到的是「要補哪一刻」
      return {
        requesterId: r.userId,
        requesterName: r.user.name,
        requesterEmail: r.user.email,
        requesterLocale: r.user.locale as Locale,
        leaveType: null,
        startAt: r.punchAt,
        endAt: r.punchAt,
        minutes: 0,
        url: env.APP_BASE_URL + '/missing-punches/' + r.id,
      };
    }
    default:
      return assertNever(requestType, 'requestType');
  }
}

/** 假別名稱以收件者的語系呈現；簽核人與申請人的語系可能不同，不能在摘要階段就決定。 */
const leaveTypeName = (s: RequestSummary, locale: Locale) =>
  s.leaveType ? leaveTypeDisplayName(s.leaveType.code, s.leaveType.customName, locale) : null;

const period = (s: RequestSummary, locale: string) =>
  formatDateTime(s.startAt, locale) + ' - ' + formatDateTime(s.endAt, locale);

/** 通知指定簽核人有待簽事項。 */
export async function notifyPendingApprover(
  prisma: PrismaClient,
  env: Env,
  mailer: MailPort,
  requestType: RequestType,
  requestId: string,
  approverId: string,
): Promise<void> {
  const [summary, approver] = await Promise.all([
    summarize(prisma, env, requestType, requestId),
    prisma.user.findUnique({ where: { id: approverId } }),
  ]);
  if (!summary || !approver) return;
  const locale = approver.locale as Locale;

  dispatch(mailer, {
    to: approver.email,
    locale,
    template: 'approval_pending',
    data: {
      approverName: approver.name,
      requesterName: summary.requesterName,
      requestKind: requestType,
      leaveTypeName: leaveTypeName(summary, locale),
      period: period(summary, locale),
      duration: formatMinutes(summary.minutes, locale),
      requestUrl: summary.url,
    },
    relatedRequestType: requestType,
    relatedRequestId: requestId,
  });
}

/** 依簽核結果通知相關人：下一關簽核人、或申請人（核准／駁回）。 */
export async function notifyAfterAction(
  prisma: PrismaClient,
  env: Env,
  mailer: MailPort,
  result: ActResult,
  approverName: string,
): Promise<void> {
  if (!result.finalized && result.nextApproverId) {
    await notifyPendingApprover(
      prisma,
      env,
      mailer,
      result.requestType,
      result.requestId,
      result.nextApproverId,
    );
    return;
  }

  const summary = await summarize(prisma, env, result.requestType, result.requestId);
  if (!summary) return;
  const locale = summary.requesterLocale;
  const common = {
    requesterName: summary.requesterName,
    requestKind: result.requestType,
    leaveTypeName: leaveTypeName(summary, locale),
    period: period(summary, locale),
    requestUrl: summary.url,
  };

  if (result.requestStatus === RequestStatus.APPROVED) {
    dispatch(mailer, {
      to: summary.requesterEmail,
      locale,
      template: 'approval_approved',
      data: { ...common, duration: formatMinutes(summary.minutes, locale) },
      relatedRequestType: result.requestType,
      relatedRequestId: result.requestId,
    });
  } else if (result.requestStatus === RequestStatus.REJECTED) {
    dispatch(mailer, {
      to: summary.requesterEmail,
      locale,
      template: 'approval_rejected',
      data: { ...common, approverName, comment: result.step.comment ?? '' },
      relatedRequestType: result.requestType,
      relatedRequestId: result.requestId,
    });
  }
}
