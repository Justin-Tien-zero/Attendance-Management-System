import type { WorkingDayInfo } from '@ams/shared';
import { api } from './client';

/**
 * 工作日與班次資訊。
 *
 * 首頁的時間刻度需要班次起訖與休息時段，而 `TodayClockState` 只帶打卡結果。
 * 這兩項來自既有的工作日查詢端點，不必為了畫面新增後端欄位。
 * 回應也帶有當日適用的班別（含調班），「我的班表」月曆直接使用。
 */
export const calendarApi = {
  workingDays: (from: string, to: string, userId?: string) =>
    api
      .get<{ items: WorkingDayInfo[] }>('/api/holidays/working-days', {
        params: { from, to, ...(userId ? { userId } : {}) },
      })
      .then((r) => r.data.items),
};
