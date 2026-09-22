import type { DeputyAssignmentDetail, RespondToDeputyInput } from '@ams/shared';
import { api } from './client';

export const deputiesApi = {
  list: () =>
    api
      .get<{ assignedToMe: DeputyAssignmentDetail[]; assignedByMe: DeputyAssignmentDetail[] }>(
        '/api/deputies',
      )
      .then((r) => r.data),
  respond: (leaveRequestId: string, input: RespondToDeputyInput) =>
    api.post('/api/deputies/' + leaveRequestId + '/respond', input),
  change: (leaveRequestId: string, deputyId: string, adminReason?: string) =>
    api.post('/api/deputies/' + leaveRequestId + '/change', { deputyId, adminReason }),
};
