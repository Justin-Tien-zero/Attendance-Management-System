import type { ApprovalStepDetail } from '@ams/shared';
import { Steps, Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import { fmtDateTime } from '../lib/format';

const STATUS_MAP: Record<string, 'wait' | 'process' | 'finish' | 'error'> = {
  waiting: 'wait',
  pending: 'process',
  approved: 'finish',
  rejected: 'error',
  invalidated: 'wait',
};

/** 簽核歷程：每一關的簽核人、結果、意見與時間；代簽時同時顯示原簽核人與實際簽核人。 */
export function ApprovalHistory({ steps }: { steps: ApprovalStepDetail[] }) {
  const { t } = useTranslation(['leave', 'common']);
  return (
    <Steps
      direction="vertical"
      size="small"
      items={steps.map((s) => ({
        status: STATUS_MAP[s.status] ?? 'wait',
        title: `${t('leave:history.step', { n: s.stepOrder })} · ${s.approverName} · ${t('common:status.' + s.status)}`,
        description: (
          <div>
            {s.actedById && s.actedById !== s.approverId && (
              <Typography.Text type="warning">
                {t('leave:history.actedBy', { name: s.actedByName })}
              </Typography.Text>
            )}
            {s.comment && <div>{s.comment}</div>}
            {s.actedAt && (
              <Typography.Text type="secondary">{fmtDateTime(s.actedAt)}</Typography.Text>
            )}
          </div>
        ),
      }))}
    />
  );
}
