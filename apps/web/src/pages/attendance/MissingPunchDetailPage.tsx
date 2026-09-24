import { RequestStatus } from '@ams/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Card, Descriptions, Popconfirm, Space, Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router-dom';
import { missingPunchesApi } from '../../api/missingPunches';
import { useAuth } from '../../auth/AuthContext';
import { ApprovalHistory } from '../../components/ApprovalHistory';
import { StatusTag } from '../../components/StatusTag';
import { describeError } from '../../lib/errors';
import { fmtDate, fmtDateTime } from '../../lib/format';

/** 補卡申請詳情：內容、簽核歷程，待簽核時申請人可取消。 */
export function MissingPunchDetailPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation(['attendance', 'leave', 'common']);
  const { message } = App.useApp();
  const { user } = useAuth();
  const qc = useQueryClient();

  const q = useQuery({
    queryKey: ['missing-punches', id],
    queryFn: () => missingPunchesApi.get(id),
    enabled: !!id,
  });

  const cancel = useMutation({
    mutationFn: () => missingPunchesApi.cancel(id),
    onSuccess: () => {
      message.success(t('common:message.saved'));
      void qc.invalidateQueries({ queryKey: ['missing-punches'] });
    },
    onError: (err) => message.error(describeError(t, err)),
  });

  if (!q.data) return <Card loading />;
  const r = q.data.request;
  const canCancel = r.status === RequestStatus.PENDING && user?.id === r.userId;

  return (
    <Space direction="vertical" size="large" style={{ width: '100%', maxWidth: 900 }}>
      <Space style={{ justifyContent: 'space-between', width: '100%' }}>
        <Typography.Title level={3} style={{ margin: 0 }}>
          {t('attendance:missingPunch.detail')}
        </Typography.Title>
        <StatusTag status={r.status} />
      </Space>

      <Card>
        <Descriptions column={2} size="small">
          <Descriptions.Item label={t('common:field.name')}>{r.userName}</Descriptions.Item>
          <Descriptions.Item label={t('common:field.department')}>
            {r.departmentName ?? '-'}
          </Descriptions.Item>
          <Descriptions.Item label={t('attendance:missingPunch.workDate')}>
            {fmtDate(r.workDate)}
          </Descriptions.Item>
          <Descriptions.Item label={t('attendance:missingPunch.side.label')}>
            {t('attendance:missingPunch.side.' + r.side)}
          </Descriptions.Item>
          <Descriptions.Item label={t('attendance:missingPunch.punchTime')}>
            {fmtDateTime(r.punchAt)}
          </Descriptions.Item>
          <Descriptions.Item label={t('common:field.createdAt')}>
            {fmtDateTime(r.createdAt)}
          </Descriptions.Item>
          <Descriptions.Item label={t('common:field.reason')} span={2}>
            {r.reason}
          </Descriptions.Item>
          {r.closeReason && (
            <Descriptions.Item label={t('common:field.comment')} span={2}>
              {r.closeReason}
            </Descriptions.Item>
          )}
        </Descriptions>
      </Card>

      <Card title={t('leave:history.title')}>
        <ApprovalHistory steps={q.data.approvalHistory} />
      </Card>

      {canCancel && (
        <Popconfirm
          title={t('attendance:missingPunch.cancelConfirm')}
          onConfirm={() => cancel.mutate()}
        >
          <Button danger loading={cancel.isPending}>
            {t('common:action.cancel')}
          </Button>
        </Popconfirm>
      )}
    </Space>
  );
}
