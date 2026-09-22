import type {
  AdjustBalanceInput,
  BalanceTransactionDetail,
  LeaveBalanceDetail,
  LeaveBalanceSummary,
  PaginatedResult,
} from '@ams/shared';
import { api } from './client';

export interface MaintenanceResult {
  ran: boolean;
  granted: number;
  deferred: number;
  forfeited: number;
  usersProcessed: number;
}

export const balancesApi = {
  mine: () =>
    api.get<{ summary: LeaveBalanceSummary[] }>('/api/balances/me').then((r) => r.data.summary),
  ofUser: (userId: string) =>
    api
      .get<{ summary: LeaveBalanceSummary[]; balances: LeaveBalanceDetail[] }>(
        '/api/balances/users/' + userId,
      )
      .then((r) => r.data),
  transactions: (q: { userId?: string; leaveTypeId?: string; page?: number; pageSize?: number }) =>
    api
      .get<PaginatedResult<BalanceTransactionDetail>>('/api/balances/transactions', { params: q })
      .then((r) => r.data),
  adjust: (input: AdjustBalanceInput) =>
    api
      .post<{ summary: LeaveBalanceSummary[] }>('/api/balances/adjust', input)
      .then((r) => r.data.summary),
  runMaintenance: () =>
    api.post<MaintenanceResult>('/api/balances/maintenance/run').then((r) => r.data),
};
