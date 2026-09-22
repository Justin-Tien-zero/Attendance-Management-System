import { DeputyStatus, type DeputyAssignmentDetail } from '@ams/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, Input, Modal, Space, Table, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { deputiesApi } from '../../api/deputies';
import { DeputyStatusTag } from '../../components/StatusTag';
import { describeError } from '../../lib/errors';
import { fmtDateTime } from '../../lib/format';

/** 代理事項：回覆他人指定我代理的邀請，以及檢視我指定的代理人狀態。 */
export function DeputiesPage() {
  const { t } = useTranslation(['deputy', 'common']);
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [target, setTarget] = useState<{ item: DeputyAssignmentDetail; accept: boolean } | null>(
    null,
  );
  const [reason, setReason] = useState('');

  const q = useQuery({ queryKey: ['deputies'], queryFn: deputiesApi.list });

  const respond = useMutation({
    mutationFn: () =>
      deputiesApi.respond(
        target!.item.leaveRequestId,
        target!.accept ? { accept: true } : { accept: false, reason: reason.trim() },
      ),
    onSuccess: () => {
      message.success(t('common:message.saved'));
      setTarget(null);
      void qc.invalidateQueries({ queryKey: ['deputies'] });
      void qc.invalidateQueries({ queryKey: ['approvals'] });
    },
    onError: (err) => message.error(describeError(t, err)),
  });

  const base = (who: 'requesterName' | 'deputyName'): ColumnsType<DeputyAssignmentDetail> => [
    {
      title: who === 'requesterName' ? t('common:field.name') : t('common:field.deputy'),
      render: (_, r) => <Link to={'/leaves/' + r.leaveRequestId}>{r[who]}</Link>,
    },
    {
      title: t('common:field.startAt'),
      dataIndex: 'startAt',
      render: (v: string) => fmtDateTime(v),
    },
    { title: t('common:field.endAt'), dataIndex: 'endAt', render: (v: string) => fmtDateTime(v) },
    {
      title: t('common:field.status'),
      dataIndex: 'status',
      render: (v: DeputyStatus) => <DeputyStatusTag status={v} />,
    },
    {
      title: t('deputy:declineReason'),
      dataIndex: 'rejectionReason',
      render: (v: string | null) => v ?? '-',
    },
  ];

  const toMeColumns: ColumnsType<DeputyAssignmentDetail> = [
    ...base('requesterName'),
    {
      title: t('common:field.actions'),
      render: (_, r) =>
        r.status === DeputyStatus.PENDING ? (
          <Space>
            <Button
              type="primary"
              size="small"
              onClick={() => {
                setTarget({ item: r, accept: true });
                setReason('');
              }}
            >
              {t('common:action.accept')}
            </Button>
            <Button
              danger
              size="small"
              onClick={() => {
                setTarget({ item: r, accept: false });
                setReason('');
              }}
            >
              {t('common:action.decline')}
            </Button>
          </Space>
        ) : (
          r.respondedAt && fmtDateTime(r.respondedAt)
        ),
    },
  ];

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Typography.Title level={3} style={{ margin: 0 }}>
        {t('deputy:title')}
      </Typography.Title>

      <Card title={t('deputy:assignedToMe')}>
        <Table
          rowKey="leaveRequestId"
          loading={q.isLoading}
          columns={toMeColumns}
          dataSource={q.data?.assignedToMe ?? []}
          pagination={false}
          scroll={{ x: 800 }}
        />
      </Card>

      <Card title={t('deputy:assignedByMe')}>
        <Table
          rowKey="leaveRequestId"
          loading={q.isLoading}
          columns={base('deputyName')}
          dataSource={q.data?.assignedByMe ?? []}
          pagination={false}
          scroll={{ x: 800 }}
        />
      </Card>

      <Modal
        open={!!target}
        title={t('deputy:respond')}
        onCancel={() => setTarget(null)}
        onOk={() => respond.mutate()}
        okButtonProps={{
          danger: target ? !target.accept : false,
          disabled: target ? !target.accept && !reason.trim() : true,
        }}
        confirmLoading={respond.isPending}
        destroyOnHidden
      >
        {target && (
          <Space direction="vertical" style={{ width: '100%' }}>
            <Alert
              type="info"
              showIcon
              message={t('deputy:invitation', { name: target.item.requesterName })}
              description={target.accept ? t('deputy:acceptConfirm') : undefined}
            />
            {!target.accept && (
              <Input.TextArea
                rows={3}
                placeholder={t('deputy:declineReasonRequired')}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            )}
          </Space>
        )}
      </Modal>
    </Space>
  );
}
