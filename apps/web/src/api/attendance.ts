import type {
  AdjustAttendanceInput,
  AttendanceRecordDetail,
  ListAttendanceQuery,
  PaginatedResult,
  TodayClockState,
} from '@ams/shared';
import { api } from './client';

export const attendanceApi = {
  today: () => api.get<TodayClockState>('/api/attendance/today').then((r) => r.data),
  clockIn: () =>
    api
      .post<{ record: AttendanceRecordDetail }>('/api/attendance/clock-in')
      .then((r) => r.data.record),
  clockOut: () =>
    api
      .post<{ record: AttendanceRecordDetail }>('/api/attendance/clock-out')
      .then((r) => r.data.record),
  mine: (from: string, to: string) =>
    api
      .get<{ items: AttendanceRecordDetail[] }>('/api/attendance/me', { params: { from, to } })
      .then((r) => r.data.items),
  list: (q: Partial<ListAttendanceQuery>) =>
    api
      .get<PaginatedResult<AttendanceRecordDetail>>('/api/attendance', { params: q })
      .then((r) => r.data),
  adjust: (input: AdjustAttendanceInput) =>
    api
      .post<{ record: AttendanceRecordDetail }>('/api/attendance/adjust', input)
      .then((r) => r.data.record),
};
