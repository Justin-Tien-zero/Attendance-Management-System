import type {
  AttendanceResponse,
  DailyAttendanceResponse,
  DashboardDimension,
  DashboardInterval,
  WorkforceResponse,
} from '@ams/shared';
import { api } from './client';

/** 所有指標共用的期間參數。 */
export interface DashboardRange {
  from: string;
  to: string;
}

export const dashboardApi = {
  /** 人力指標、人數趨勢與兩張組成環圈圖 */
  workforce: (range: DashboardRange, interval: DashboardInterval) =>
    api
      .get<WorkforceResponse>('/api/dashboard/workforce', { params: { ...range, interval } })
      .then((r) => r.data),

  /** 整體、依部門與依班別的出勤率 */
  attendance: (range: DashboardRange) =>
    api.get<AttendanceResponse>('/api/dashboard/attendance', { params: range }).then((r) => r.data),

  /** 出勤率的每日明細。只在使用者點開下鑽時才呼叫 */
  daily: (range: DashboardRange, dimension: DashboardDimension, groupKey?: string | null) =>
    api
      .get<DailyAttendanceResponse>('/api/dashboard/attendance/daily', {
        params: {
          ...range,
          dimension,
          ...(groupKey
            ? dimension === 'department'
              ? { departmentId: groupKey }
              : { scheduleCode: groupKey }
            : {}),
        },
      })
      .then((r) => r.data),
};
