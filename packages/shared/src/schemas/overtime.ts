import { z } from 'zod';
import { CompensationType, RequestStatus } from '../enums';
import {
  idSchema,
  isoDateSchema,
  isoDateTimeSchema,
  paginationQuerySchema,
  reasonSchema,
  trimmedString,
} from './common';

/** 加班單。補償方式於申請時由員工選擇。 */
export const createOvertimeRequestSchema = z
  .object({
    startAt: isoDateTimeSchema,
    endAt: isoDateTimeSchema,
    reason: trimmedString(500),
    compensationType: z.nativeEnum(CompensationType, {
      required_error: '請選擇補償方式',
    }),
  })
  .refine((v) => new Date(v.endAt) > new Date(v.startAt), {
    message: '結束時間必須晚於起始時間',
    path: ['endAt'],
  });
export type CreateOvertimeRequestInput = z.infer<typeof createOvertimeRequestSchema>;

export const listOvertimeRequestsQuerySchema = paginationQuerySchema.extend({
  userId: idSchema.optional(),
  departmentId: idSchema.optional(),
  status: z.nativeEnum(RequestStatus).optional(),
  compensationType: z.nativeEnum(CompensationType).optional(),
  from: isoDateSchema.optional(),
  to: isoDateSchema.optional(),
});
export type ListOvertimeRequestsQuery = z.infer<typeof listOvertimeRequestsQuerySchema>;

/** 管理者撤銷已核准的加班單。若曾轉入補休，會一併扣回。 */
export const revokeOvertimeRequestSchema = z.object({
  reason: reasonSchema,
});
export type RevokeOvertimeRequestInput = z.infer<typeof revokeOvertimeRequestSchema>;

export interface OvertimeRequestDetail {
  id: string;
  userId: string;
  userName: string;
  departmentName: string | null;
  workDate: string;
  startAt: string;
  endAt: string;
  /** 申請時數 */
  requestedMinutes: number;
  /** 核准時數。簽核人可調降，但不得超過申請時數 */
  approvedMinutes: number | null;
  compensationType: CompensationType;
  reason: string;
  status: RequestStatus;
  /** 轉補休時產生的額度 */
  compOffBalanceId: string | null;
  revokedReason: string | null;
  createdAt: string;
  updatedAt: string;
}
