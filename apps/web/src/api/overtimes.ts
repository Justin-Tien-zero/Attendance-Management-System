import type {
  ApprovalStepDetail,
  CreateOvertimeRequestInput,
  ListOvertimeRequestsQuery,
  OvertimeRequestDetail,
  PaginatedResult,
} from '@ams/shared';
import { api } from './client';

export const overtimesApi = {
  create: (input: CreateOvertimeRequestInput) =>
    api
      .post<{ request: OvertimeRequestDetail }>('/api/overtimes', input)
      .then((r) => r.data.request),
  list: (q: Partial<ListOvertimeRequestsQuery>) =>
    api
      .get<PaginatedResult<OvertimeRequestDetail>>('/api/overtimes', { params: q })
      .then((r) => r.data),
  get: (id: string) =>
    api
      .get<{ request: OvertimeRequestDetail; approvalHistory: ApprovalStepDetail[] }>(
        '/api/overtimes/' + id,
      )
      .then((r) => r.data),
  cancel: (id: string) =>
    api
      .post<{ request: OvertimeRequestDetail }>('/api/overtimes/' + id + '/cancel')
      .then((r) => r.data.request),
  revoke: (id: string, reason: string) =>
    api
      .post<{ request: OvertimeRequestDetail }>('/api/overtimes/' + id + '/revoke', { reason })
      .then((r) => r.data.request),
};
