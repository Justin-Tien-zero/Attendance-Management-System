import type {
  ApprovalStepDetail,
  CreateLeaveRequestForUserInput,
  CreateLeaveRequestInput,
  LeaveDurationPreview,
  LeaveRequestDetail,
  LeaveTypeDetail,
  ListLeaveRequestsQuery,
  PaginatedResult,
  PreviewLeaveDurationInput,
} from '@ams/shared';
import { api } from './client';

export const leavesApi = {
  types: () => api.get<{ items: LeaveTypeDetail[] }>('/api/leave-types').then((r) => r.data.items),
  preview: (input: PreviewLeaveDurationInput) =>
    api.post<LeaveDurationPreview>('/api/leaves/preview', input).then((r) => r.data),
  create: (input: CreateLeaveRequestInput) =>
    api.post<{ request: LeaveRequestDetail }>('/api/leaves', input).then((r) => r.data.request),
  createForUser: (input: CreateLeaveRequestForUserInput) =>
    api
      .post<{ request: LeaveRequestDetail }>('/api/leaves/for-user', input)
      .then((r) => r.data.request),
  list: (q: Partial<ListLeaveRequestsQuery>) =>
    api.get<PaginatedResult<LeaveRequestDetail>>('/api/leaves', { params: q }).then((r) => r.data),
  get: (id: string) =>
    api
      .get<{ request: LeaveRequestDetail; approvalHistory: ApprovalStepDetail[] }>(
        '/api/leaves/' + id,
      )
      .then((r) => r.data),
  cancel: (id: string, reason?: string) =>
    api
      .post<{ request: LeaveRequestDetail }>('/api/leaves/' + id + '/cancel', { reason })
      .then((r) => r.data.request),
  uploadAttachment: (file: File) => {
    const form = new FormData();
    form.append('file', file);
    return api
      .post<{ attachment: { id: string; fileName: string; mimeType: string; sizeBytes: number } }>(
        '/api/attachments',
        form,
        {
          headers: { 'Content-Type': 'multipart/form-data' },
        },
      )
      .then((r) => r.data.attachment);
  },
  attachmentUrl: (id: string) => (api.defaults.baseURL ?? '') + '/api/attachments/' + id,
};
