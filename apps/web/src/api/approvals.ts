import type {
  ApproveInput,
  BatchApproveResult,
  ListPendingApprovalsQuery,
  PaginatedResult,
  PendingApprovalItem,
  RejectInput,
} from '@ams/shared';
import { api } from './client';

export const approvalsApi = {
  pending: (q: Partial<ListPendingApprovalsQuery>) =>
    api
      .get<PaginatedResult<PendingApprovalItem>>('/api/approvals/pending', { params: q })
      .then((r) => r.data),
  pendingCount: () =>
    api.get<{ count: number }>('/api/approvals/pending/count').then((r) => r.data.count),
  approve: (stepId: string, input: ApproveInput) =>
    api.post('/api/approvals/steps/' + stepId + '/approve', input),
  reject: (stepId: string, input: RejectInput) =>
    api.post('/api/approvals/steps/' + stepId + '/reject', input),
  batchApprove: (stepIds: string[], comment?: string) =>
    api
      .post<BatchApproveResult>('/api/approvals/batch-approve', { stepIds, comment })
      .then((r) => r.data),
  reassign: (stepId: string, approverId: string, reason: string) =>
    api.post('/api/approvals/steps/' + stepId + '/reassign', { approverId, reason }),
};
