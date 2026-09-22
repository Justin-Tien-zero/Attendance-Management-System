import { Role } from '@ams/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, Descriptions, Input, Modal, Space, Typography } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router-dom';
import { leavesApi } from '../../api/leaves';
import { useAuth } from '../../auth/AuthContext';
import { ApprovalHistory } from '../../components/ApprovalHistory';
import { DeputyStatusTag, StatusTag } from '../../components/StatusTag';
import { describeError } from '../../lib/errors';
import { fmtDateTime, fmtMinutes, leaveTypeLabel } from '../../lib/format';

/** 假單詳情：資訊、簽核歷程（Steps）、取消操作（依狀態決定可用方式）。 */
export function LeaveDetailPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation(['leave', 'common']);
  const { message } = App.useApp();
  const { user } = useAuth();
  const qc = useQueryClient();
  const [cancelOpen, setCancelOpen] = useState(false);
  const [reason, setReason] = useState('');

  const q = useQuery({ queryKey: ['leaves', id], queryFn: () => leavesApi.get(id), enabled: !!id });
  const cancel = useMutation({
    mutationFn: () => leavesApi.cancel(id, reason || undefined),
    onSuccess: () => {
      message.success(t('common:message.saved'));
      setCancelOpen(false);
      void qc.invalidateQueries({ queryKey: ['leaves'] });
      void qc.invalidateQueries({ queryKey: ['balances'] });
    },
    onError: (err) => message.error(describeError(t, err)),
  });

  if (!q.data) return <Card loading />;
  const r = q.data.request;
  const isAdmin = user?.role === Role.ADMIN;
  const isOwner = user?.id === r.userId;
  const started = new Date(r.startAt) <= new Date();
  // 待簽核：本人可取消；已核准未開始：本人可取消；已開始：僅管理者
  const canCancel =
    (r.status === 'pending' && (isOwner || isAdmin)) ||
    (r.status === 'approved' && ((!started && (isOwner || isAdmin)) || (started && isAdmin)));
  const needsReason = r.status === 'approved' && started;

  return (
    <Space direction="vertical" size="large" style={{ width: '100%', maxWidth: 900 }}>
      <Space style={{ justifyContent: 'space-between', width: '100%' }}>
        <Typography.Title level={3} style={{ margin: 0 }}>
          {t('leave:detail')}
        </Typography.Title>
        <StatusTag status={r.status} />
      </Space>

      <Card>
        <Descriptions column={2} size="small">
          <Descriptions.Item label={t('common:field.name')}>{r.userName}</Descriptions.Item>
          <Descriptions.Item label={t('common:field.department')}>
            {r.departmentName ?? '-'}
          </Descriptions.Item>
          <Descriptions.Item label={t('common:field.leaveType')}>
            {leaveTypeLabel(t, r.leaveTypeCode)}
          </Descriptions.Item>
          <Descriptions.Item label={t('leave:unit.label')}>
            {t('leave:unit.' + r.unit)}
          </Descriptions.Item>
          <Descriptions.Item label={t('common:field.minutes')}>
            {fmtMinutes(t, r.totalMinutes)}
          </Descriptions.Item>
          <Descriptions.Item label={t('common:field.startAt')}>
            {fmtDateTime(r.startAt)}
          </Descriptions.Item>
          <Descriptions.Item label={t('common:field.endAt')}>
            {fmtDateTime(r.endAt)}
          </Descriptions.Item>
          <Descriptions.Item label={t('common:field.reason')} span={2}>
            {r.reason}
          </Descriptions.Item>
          <Descriptions.Item label={t('common:field.deputy')}>
            {r.deputyName ? (
              <Space>
                {r.deputyName}
                <DeputyStatusTag status={r.deputyStatus} />
              </Space>
            ) : (
              '-'
            )}
            {r.deputyRejectionReason && (
              <div>
                <Typography.Text type="danger">{r.deputyRejectionReason}</Typography.Text>
              </div>
            )}
          </Descriptions.Item>
          <Descriptions.Item label={t('common:field.attachment')}>
            {r.attachmentId ? (
              <a href={leavesApi.attachmentUrl(r.attachmentId)} target="_blank" rel="noreferrer">
                {r.attachmentFileName}
              </a>
            ) : (
              '-'
            )}
          </Descriptions.Item>
          <Descriptions.Item label={t('common:field.createdAt')}>
            {fmtDateTime(r.createdAt)}
          </Descriptions.Item>
        </Descriptions>
      </Card>

      <Card title={t('leave:history.title')}>
        <ApprovalHistory steps={q.data.approvalHistory} />
      </Card>

      {isOwner && r.status === 'approved' && started && !isAdmin && (
        <Alert type="info" showIcon message={t('leave:cancel.adminOnly')} />
      )}
      {canCancel && (
        <Button danger onClick={() => setCancelOpen(true)}>
          {t('leave:cancel.title')}
        </Button>
      )}

      <Modal
        open={cancelOpen}
        title={t('leave:cancel.title')}
        onCancel={() => setCancelOpen(false)}
        onOk={() => cancel.mutate()}
        okButtonProps={{ danger: true, disabled: needsReason && !reason.trim() }}
        confirmLoading={cancel.isPending}
      >
        <Space direction="vertical" style={{ width: '100%' }}>
          <div>{t('leave:cancel.confirm')}</div>
          {r.status === 'approved' && (
            <Alert type="warning" showIcon message={t('leave:cancel.refundHint')} />
          )}
          {needsReason && (
            <Input.TextArea
              rows={2}
              placeholder={t('leave:cancel.reasonRequired')}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          )}
        </Space>
      </Modal>
    </Space>
  );
}
