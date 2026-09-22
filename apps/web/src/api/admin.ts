import type {
  ApprovalFlowRuleDetail,
  ApprovalFlowRuleInput,
  CreateLeaveTypeInput,
  EmailLogDetail,
  HolidayInput,
  HolidayType,
  ImportHolidaysInput,
  ImportHolidaysResult,
  LeaveTypeDetail,
  ListEmailLogsQuery,
  PaginatedResult,
  UpdateApprovalFlowRuleInput,
  UpdateLeaveTypeInput,
  UpdateWorkScheduleInput,
  WorkScheduleDetail,
  WorkScheduleInput,
} from '@ams/shared';
import { api } from './client';

export interface HolidayItem {
  id: string;
  date: string;
  name: string;
  type: HolidayType;
}

export const schedulesApi = {
  list: () =>
    api.get<{ items: WorkScheduleDetail[] }>('/api/work-schedules').then((r) => r.data.items),
  create: (input: WorkScheduleInput) => api.post('/api/work-schedules', input),
  update: (id: string, input: UpdateWorkScheduleInput) =>
    api.patch('/api/work-schedules/' + id, input),
  remove: (id: string) => api.delete('/api/work-schedules/' + id),
};

export const holidaysApi = {
  list: (from: string, to: string) =>
    api
      .get<{ items: HolidayItem[] }>('/api/holidays', { params: { from, to } })
      .then((r) => r.data.items),
  create: (input: HolidayInput) => api.post('/api/holidays', input),
  update: (id: string, input: Partial<HolidayInput>) => api.patch('/api/holidays/' + id, input),
  remove: (id: string) => api.delete('/api/holidays/' + id),
  import: (input: ImportHolidaysInput) =>
    api.post<ImportHolidaysResult>('/api/holidays/import', input).then((r) => r.data),
};

export const leaveTypesApi = {
  list: () => api.get<{ items: LeaveTypeDetail[] }>('/api/leave-types').then((r) => r.data.items),
  create: (input: CreateLeaveTypeInput) => api.post('/api/leave-types', input),
  update: (id: string, input: UpdateLeaveTypeInput) => api.patch('/api/leave-types/' + id, input),
  remove: (id: string) => api.delete('/api/leave-types/' + id),
};

export const approvalRulesApi = {
  list: () =>
    api.get<{ items: ApprovalFlowRuleDetail[] }>('/api/approval-rules').then((r) => r.data.items),
  create: (input: ApprovalFlowRuleInput) => api.post('/api/approval-rules', input),
  update: (id: string, input: UpdateApprovalFlowRuleInput) =>
    api.patch('/api/approval-rules/' + id, input),
  remove: (id: string) => api.delete('/api/approval-rules/' + id),
};

export const emailLogsApi = {
  list: (q: Partial<ListEmailLogsQuery>) =>
    api.get<PaginatedResult<EmailLogDetail>>('/api/mail/logs', { params: q }).then((r) => r.data),
  resend: (id: string) => api.post('/api/mail/logs/' + id + '/resend'),
};
