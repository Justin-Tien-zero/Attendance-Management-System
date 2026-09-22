import { Tag } from 'antd';
import { useTranslation } from 'react-i18next';

const REQUEST_COLORS: Record<string, string> = {
  pending: 'processing',
  approved: 'success',
  rejected: 'error',
  cancelled: 'default',
  revoked: 'warning',
  waiting: 'default',
  invalidated: 'default',
  active: 'success',
  suspended: 'warning',
  resigned: 'default',
  sent: 'success',
  failed: 'error',
};

const ATTENDANCE_COLORS: Record<string, string> = {
  normal: 'success',
  late: 'warning',
  early_leave: 'warning',
  late_and_early_leave: 'error',
  missing_punch: 'error',
  absent: 'error',
  non_working_day: 'default',
};

/** 單據／使用者狀態標籤。 */
export function StatusTag({ status }: { status: string }) {
  const { t } = useTranslation('common');
  return (
    <Tag color={REQUEST_COLORS[status] ?? 'default'}>
      {t('status.' + status, { defaultValue: status })}
    </Tag>
  );
}

/** 出勤狀態標籤。 */
export function AttendanceStatusTag({ status }: { status: string }) {
  const { t } = useTranslation('attendance');
  return (
    <Tag color={ATTENDANCE_COLORS[status] ?? 'default'}>
      {t('status.' + status, { defaultValue: status })}
    </Tag>
  );
}

/** 代理狀態標籤。 */
export function DeputyStatusTag({ status }: { status: string | null }) {
  const { t } = useTranslation('common');
  if (!status) return null;
  const color = status === 'accepted' ? 'success' : status === 'rejected' ? 'error' : 'processing';
  const key = 'status.deputy' + status.charAt(0).toUpperCase() + status.slice(1);
  return <Tag color={color}>{t(key, { defaultValue: status })}</Tag>;
}
