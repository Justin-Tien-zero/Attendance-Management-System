import type {
  CancelMissingPunchRequestInput,
  CreateMissingPunchRequestInput,
  ListMissingPunchRequestsQuery,
  MissingPunchQuota,
  MissingPunchRequestDetail,
  MissingPunchSide,
  PaginatedResult,
} from '@ams/shared';
import type { ApprovalStepDetail } from '@ams/shared';
import { api } from './client';

export const missingPunchesApi = {
  /** 送出前查詢規則與剩餘次數，決定是否顯示時刻欄位 */
  quota: (workDate: string, side: MissingPunchSide) =>
    api
      .get<MissingPunchQuota>('/api/missing-punches/quota', { params: { workDate, side } })
      .then((r) => r.data),
  create: (input: CreateMissingPunchRequestInput) =>
    api
      .post<{ request: MissingPunchRequestDetail }>('/api/missing-punches', input)
      .then((r) => r.data.request),
  list: (q: Partial<ListMissingPunchRequestsQuery>) =>
    api
      .get<PaginatedResult<MissingPunchRequestDetail>>('/api/missing-punches', { params: q })
      .then((r) => r.data),
  get: (id: string) =>
    api
      .get<{ request: MissingPunchRequestDetail; approvalHistory: ApprovalStepDetail[] }>(
        '/api/missing-punches/' + id,
      )
      .then((r) => r.data),
  cancel: (id: string, input: CancelMissingPunchRequestInput = {}) =>
    api.post('/api/missing-punches/' + id + '/cancel', input),
};
