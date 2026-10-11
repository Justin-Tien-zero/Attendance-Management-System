import type {
  ChangeUserStatusInput,
  CreateUserInput,
  ListUsersQuery,
  PaginatedResult,
  UpdateMyProfileInput,
  UpdateUserInput,
  UserDetail,
} from '@ams/shared';
import { api } from './client';

export interface SuspensionBlockers {
  subordinates: { id: string; name: string; employeeNo: string }[];
  pendingApprovals: { stepId: string; requestType: string; requestId: string }[];
}

export const usersApi = {
  me: () => api.get<{ user: UserDetail }>('/api/users/me').then((r) => r.data.user),
  updateMe: (input: UpdateMyProfileInput) =>
    api.patch<{ user: UserDetail }>('/api/users/me', input).then((r) => r.data.user),
  list: (q: Partial<ListUsersQuery>) =>
    api.get<PaginatedResult<UserDetail>>('/api/users', { params: q }).then((r) => r.data),
  get: (id: string) => api.get<{ user: UserDetail }>('/api/users/' + id).then((r) => r.data.user),
  create: (input: CreateUserInput) =>
    api
      // 寄信在背景進行，建立當下還沒有結果，因此只會是 queued。
      // 實際成敗由寄送紀錄頁面承擔
      .post<{ user: UserDetail; emailDelivery: { status: 'queued' } }>('/api/users', input)
      .then((r) => r.data),
  update: (id: string, input: UpdateUserInput) =>
    api.patch<{ user: UserDetail }>('/api/users/' + id, input).then((r) => r.data.user),
  changeStatus: (id: string, input: ChangeUserStatusInput) =>
    api.post<{ user: UserDetail }>('/api/users/' + id + '/status', input).then((r) => r.data.user),
  resendCredentials: (id: string) => api.post('/api/users/' + id + '/resend-credentials'),
  suspensionBlockers: (id: string) =>
    api.get<SuspensionBlockers>('/api/users/' + id + '/suspension-blockers').then((r) => r.data),
};
