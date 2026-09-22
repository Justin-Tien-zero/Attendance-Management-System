import type {
  AnomalyQuery,
  AnomalyRow,
  AttendanceSummary,
  BalanceOverviewQuery,
  BalanceOverviewRow,
  DepartmentReportQuery,
  MonthlyReport,
  MonthlyReportQuery,
  PaginatedResult,
} from '@ams/shared';
import { currentLocale } from '../i18n';
import { api } from './client';

/** 下載 CSV：以 blob 取回並觸發瀏覽器儲存，匯出語系跟隨目前介面語系。 */
async function download(path: string, params: Record<string, unknown>, fallbackName: string) {
  let res;
  try {
    res = await api.get<Blob>(path, {
      params: { ...params, locale: currentLocale() },
      responseType: 'blob',
    });
  } catch (error) {
    // 錯誤回應也會被當成 blob，先還原成 JSON 才能依錯誤代碼翻譯
    const data = (error as { response?: { data?: unknown } })?.response?.data;
    if (data instanceof Blob) {
      try {
        (error as { response: { data: unknown } }).response.data = JSON.parse(await data.text());
      } catch {
        /* 非 JSON 內容就維持原樣 */
      }
    }
    throw error;
  }
  const disposition = String(res.headers['content-disposition'] ?? '');
  const match = /filename\*=UTF-8''([^;]+)|filename="?([^";]+)"?/i.exec(disposition);
  const name = match ? decodeURIComponent(match[1] ?? match[2]) : fallbackName;
  const url = URL.createObjectURL(res.data);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

export const reportsApi = {
  monthly: (q: MonthlyReportQuery) =>
    api.get<MonthlyReport>('/api/reports/monthly', { params: q }).then((r) => r.data),
  exportMonthly: (q: MonthlyReportQuery) =>
    download('/api/reports/monthly/export', q, 'monthly.csv'),
  department: (q: Partial<DepartmentReportQuery> & { year: number; month: number }) =>
    api
      .get<{ items: AttendanceSummary[] }>('/api/reports/department', { params: q })
      .then((r) => r.data.items),
  exportDepartment: (q: Partial<DepartmentReportQuery> & { year: number; month: number }) =>
    download('/api/reports/department/export', q, 'department.csv'),
  anomalies: (q: Partial<AnomalyQuery> & { from: string; to: string }) =>
    api
      .get<PaginatedResult<AnomalyRow>>('/api/reports/anomalies', { params: q })
      .then((r) => r.data),
  exportAnomalies: (q: Partial<AnomalyQuery> & { from: string; to: string }) =>
    download('/api/reports/anomalies/export', q, 'anomalies.csv'),
  balances: (q: Partial<BalanceOverviewQuery>) =>
    api
      .get<PaginatedResult<BalanceOverviewRow>>('/api/reports/balances', { params: q })
      .then((r) => r.data),
  exportBalances: (q: Partial<BalanceOverviewQuery>) =>
    download('/api/reports/balances/export', q, 'balances.csv'),
};
