import { Role } from '@ams/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App,
  Button,
  Card,
  Descriptions,
  Input,
  Modal,
  Popconfirm,
  Space,
  Typography,
} from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router-dom';
import { overtimesApi } from '../../api/overtimes';
import { useAuth } from '../../auth/AuthContext';
import { ApprovalHistory } from '../../components/ApprovalHistory';
import { StatusTag } from '../../components/StatusTag';
import { describeError } from '../../lib/errors';
import { fmtDateTime, fmtMinutes } from '../../lib/format';

/** 加班單詳情：同時顯示申請時數與核准時數，以及簽核歷程。 */
export function OvertimeDetailPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation(['overtime', 'leave', 'common']);
  const { message } = App.useApp();
  const { user } = useAuth();
  const qc = useQueryClient();
  const [revokeOpen, setRevokeOpen] = useState(false);
  const [reason, setReason] = useState('');

  const q = useQuery({
    queryKey: ['overtimes', id],
    queryFn: () => overtimesApi.get(id),
    enabled: !!id,
  });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['overtimes'] });
    void qc.invalidateQueries({ queryKey: ['balances'] });
  };
  const cancel = useMutation({
    mutationFn: () => overtimesApi.cancel(id),
    onSuccess: () => {
      message.success(t('common:message.saved'));
      refresh();
    },
    onError: (err) => message.error(describeError(t, err)),
  });
  const revoke = useMutation({
    mutationFn: () => overtimesApi.revoke(id, reason),
    onSuccess: () => {
      message.success(t('common:message.saved'));
      setRevokeOpen(false);
      refresh();
    },
    onError: (err) => message.error(describeError(t, err)),
  });

  if (!q.data) return <Card loading />;
  const r = q.data.request;
  const isAdmin = user?.role === Role.ADMIN;
  const isOwner = user?.id === r.userId;

  return (
    <Space direction="vertical" size="large" style={{ width: '100%', maxWidth: 900 }}>
      <Space style={{ justifyContent: 'space-between', width: '100%' }}>
        <Typography.Title level={3} style={{ margin: 0 }}>
          {t('overtime:detail')}
        </Typography.Title>
        <StatusTag status={r.status} />
      </Space>

      <Card>
        <Descriptions column={2} size="small">
          <Descriptions.Item label={t('common:field.name')}>{r.userName}</Descriptions.Item>
          <Descriptions.Item label={t('common:field.department')}>
            {r.departmentName ?? '-'}
          </Descriptions.Item>
          <Descriptions.Item label={t('common:field.startAt')}>
            {fmtDateTime(r.startAt)}
          </Descriptions.Item>
          <Descriptions.Item label={t('common:field.endAt')}>
            {fmtDateTime(r.endAt)}
          </Descriptions.Item>
          <Descriptions.Item label={t('overtime:form.requestedMinutes')}>
            {fmtMinutes(t, r.requestedMinutes)}
          </Descriptions.Item>
          <Descriptions.Item label={t('overtime:form.approvedMinutes')}>
            {r.approvedMinutes !== null ? fmtMinutes(t, r.approvedMinutes) : '-'}
          </Descriptions.Item>
          <Descriptions.Item label={t('overtime:compensation.label')}>
            {t('overtime:compensation.' + r.compensationType)}
          </Descriptions.Item>
          <Descriptions.Item label={t('common:field.createdAt')}>
            {fmtDateTime(r.createdAt)}
          </Descriptions.Item>
          <Descriptions.Item label={t('common:field.reason')} span={2}>
            {r.reason}
          </Descriptions.Item>
          {r.revokedReason && (
            <Descriptions.Item label={t('overtime:revoke.title')} span={2}>
              {r.revokedReason}
            </Descriptions.Item>
          )}
        </Descriptions>
      </Card>

      <Card title={t('leave:history.title')}>
        <ApprovalHistory steps={q.data.approvalHistory} />
      </Card>

      <Space>
        {isOwner && r.status === 'pending' && (
          <Popconfirm title={t('overtime:cancel.confirm')} onConfirm={() => cancel.mutate()}>
            <Button danger loading={cancel.isPending}>
              {t('common:action.cancel')}
            </Button>
          </Popconfirm>
        )}
        {isAdmin && r.status === 'approved' && (
          <Button danger onClick={() => setRevokeOpen(true)}>
            {t('overtime:revoke.title')}
          </Button>
        )}
      </Space>

      <Modal
        open={revokeOpen}
        title={t('overtime:revoke.title')}
        onCancel={() => setRevokeOpen(false)}
        onOk={() => revoke.mutate()}
        okButtonProps={{ danger: true, disabled: !reason.trim() }}
        confirmLoading={revoke.isPending}
      >
        <Space direction="vertical" style={{ width: '100%' }}>
          <Alert type="warning" showIcon message={t('overtime:revoke.hint')} />
          <Input.TextArea
            rows={2}
            placeholder={t('common:field.reason')}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Space>
      </Modal>
    </Space>
  );
}
