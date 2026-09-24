import { ErrorCode, RequestType } from '@ams/shared';
import { AppError } from '../../lib/app-error';
import { assertNever } from '../../lib/exhaustive';
import type { PrismaTransaction } from '../../lib/prisma';

/**
 * 單據類型的統一存取層。
 *
 * 簽核流程的共通步驟（載入單據、檢查狀態、結案）只需要每種單據都有的
 * 少數欄位。把「哪種類型對應哪張表」集中在這裡，讓 approval.service 等
 * 呼叫端不必各自寫一套 if/else —— 那正是補卡單曾被誤當成加班單的原因。
 *
 * 新增單據類型時只需在此補一個 case；漏補會因 assertNever 而型別檢查失敗。
 */

/** 簽核流程共通步驟所需的單據欄位。 */
export interface RequestCore {
  id: string;
  userId: string;
  status: string;
}

/** 依單據類型載入單據。找不到時回傳 null，由呼叫端決定如何回應。 */
export async function loadRequestCore(
  tx: PrismaTransaction,
  requestType: RequestType,
  requestId: string,
): Promise<RequestCore | null> {
  switch (requestType) {
    case RequestType.LEAVE:
      return tx.leaveRequest.findUnique({
        where: { id: requestId },
        select: { id: true, userId: true, status: true },
      });
    case RequestType.OVERTIME:
      return tx.overtimeRequest.findUnique({
        where: { id: requestId },
        select: { id: true, userId: true, status: true },
      });
    case RequestType.MISSING_PUNCH:
      return tx.missingPunchRequest.findUnique({
        where: { id: requestId },
        select: { id: true, userId: true, status: true },
      });
    default:
      return assertNever(requestType, 'requestType');
  }
}

/** 依單據類型更新單據的結案欄位（狀態、結案時間、結案原因）。 */
export async function closeRequest(
  tx: PrismaTransaction,
  requestType: RequestType,
  requestId: string,
  data: { status: string; closedAt: Date; closeReason?: string },
): Promise<void> {
  switch (requestType) {
    case RequestType.LEAVE:
      await tx.leaveRequest.update({ where: { id: requestId }, data });
      return;
    case RequestType.OVERTIME:
      // 加班單沒有 closeReason 欄位，駁回原因記在關卡的 comment 上
      await tx.overtimeRequest.update({
        where: { id: requestId },
        data: { status: data.status, closedAt: data.closedAt },
      });
      return;
    case RequestType.MISSING_PUNCH:
      await tx.missingPunchRequest.update({ where: { id: requestId }, data });
      return;
    default:
      return assertNever(requestType, 'requestType');
  }
}

/** 把資料庫中的字串轉為 RequestType，遇到未知值明確拋錯而非放行。 */
export function parseRequestType(value: string): RequestType {
  const known = Object.values(RequestType) as string[];
  if (!known.includes(value)) {
    throw new AppError(ErrorCode.NOT_FOUND, { params: { field: 'requestType' } });
  }
  return value as RequestType;
}
