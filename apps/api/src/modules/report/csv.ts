import { ErrorCode } from '@ams/shared';
import { AppError } from '../../lib/app-error';

/**
 * CSV 輸出。
 *
 * 以 UTF-8 帶 BOM 輸出：試算表軟體（尤其 Excel）沒有 BOM 就會把中文當成
 * 系統編碼解讀而亂碼。欄位標題依語系提供，內容中的逗號、引號與換行依 RFC 4180 轉義。
 */

const BOM = '\uFEFF';

export function escapeCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const text = String(value);
  return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
}

export function buildCsv(headers: string[], rows: unknown[][]): string {
  const lines = [headers.map(escapeCell).join(',')];
  for (const row of rows) lines.push(row.map(escapeCell).join(','));
  return BOM + lines.join('\r\n') + '\r\n';
}

/** 超過設定上限時拒絕，要求縮小查詢範圍。 */
export function assertExportSize(rowCount: number, maxRows: number): void {
  if (rowCount > maxRows) {
    throw new AppError(ErrorCode.EXPORT_TOO_MANY_ROWS, {
      params: { maxRows, actualRows: rowCount },
    });
  }
}

/** 兩種語系的欄位標題。鍵集合必須一致。 */
export const CSV_HEADERS = {
  'zh-TW': {
    date: '日期',
    isWorkingDay: '工作日',
    userName: '姓名',
    employeeNo: '員工編號',
    departmentName: '部門',
    clockInAt: '上班時間',
    clockOutAt: '下班時間',
    workMinutes: '工作時數（分）',
    status: '狀態',
    leaveTypeCode: '假別',
    leaveMinutes: '請假時數（分）',
    overtimeMinutes: '加班時數（分）',
    expectedDays: '應出勤日數',
    attendedDays: '實際出勤日數',
    lateCount: '遲到次數',
    lateMinutes: '遲到分鐘',
    earlyLeaveCount: '早退次數',
    earlyLeaveMinutes: '早退分鐘',
    missingPunchDays: '缺卡日數',
    absentDays: '缺勤日數',
    correctedDays: '補卡次數',
    overtimeCompOffMinutes: '加班轉補休（分）',
    overtimePaymentMinutes: '加班費（分）',
    anomalyType: '異常類型',
    deviationMinutes: '偏差分鐘',
    grantedMinutes: '核給（分）',
    usedMinutes: '已使用（分）',
    availableMinutes: '可用（分）',
    expiringMinutes: '即將到期（分）',
    nextExpiryAt: '到期日',
  },
  en: {
    date: 'Date',
    isWorkingDay: 'Working day',
    userName: 'Name',
    employeeNo: 'Employee No.',
    departmentName: 'Department',
    clockInAt: 'Clock in',
    clockOutAt: 'Clock out',
    workMinutes: 'Work minutes',
    status: 'Status',
    leaveTypeCode: 'Leave type',
    leaveMinutes: 'Leave minutes',
    overtimeMinutes: 'Overtime minutes',
    expectedDays: 'Expected days',
    attendedDays: 'Attended days',
    lateCount: 'Late count',
    lateMinutes: 'Late minutes',
    earlyLeaveCount: 'Early leave count',
    earlyLeaveMinutes: 'Early leave minutes',
    missingPunchDays: 'Missing punch days',
    absentDays: 'Absent days',
    correctedDays: 'Corrections',
    overtimeCompOffMinutes: 'Overtime to comp-off (min)',
    overtimePaymentMinutes: 'Overtime paid (min)',
    anomalyType: 'Anomaly type',
    deviationMinutes: 'Deviation minutes',
    grantedMinutes: 'Granted (min)',
    usedMinutes: 'Used (min)',
    availableMinutes: 'Available (min)',
    expiringMinutes: 'Expiring (min)',
    nextExpiryAt: 'Expires on',
  },
} as const;

export type CsvHeaderKey = keyof (typeof CSV_HEADERS)['zh-TW'];

export function headersFor(locale: string, keys: CsvHeaderKey[]): string[] {
  const table = locale === 'en' ? CSV_HEADERS.en : CSV_HEADERS['zh-TW'];
  return keys.map((k) => table[k]);
}
