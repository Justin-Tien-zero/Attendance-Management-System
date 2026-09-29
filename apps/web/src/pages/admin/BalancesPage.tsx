import type {
  BalanceTransactionDetail,
  LeaveBalanceDetail,
  LeaveBalanceSummary,
} from '@ams/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  App,
  Button,
  Card,
  DatePicker,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import type { Dayjs } from 'dayjs';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { balancesApi } from '../../api/balances';
import { leavesApi } from '../../api/leaves';
import { UserSelect } from '../../components/UserSelect';
import { describeError, fieldErrorMap } from '../../lib/errors';
import { fmtDate, fmtDateTime, fmtMinutes, leaveTypeLabel } from '../../lib/format';

interface AdjustValues {
  leaveTypeId: string;
  deltaMinutes: number;
  reason: string;
  expiresAt?: Dayjs;
}

/** 額度管理：查詢使用者額度、手動調整（原因必填）、異動歷程與維護作業。 */
export function BalancesPage() {
  const { t } = useTranslation(['admin', 'leave', 'common']);
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [userId, setUserId] = useState<string | undefined>();
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [form] = Form.useForm<AdjustValues>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [txPage, setTxPage] = useState(1);

  const balances = useQuery({
    queryKey: ['balances', 'user', userId],
    queryFn: () => balancesApi.ofUser(userId!),
    enabled: !!userId,
  });
  const tx = useQuery({
    queryKey: ['balances', 'transactions', userId, txPage],
    queryFn: () => balancesApi.transactions({ userId, page: txPage, pageSize: 20 }),
    enabled: !!userId,
  });
  const types = useQuery({ queryKey: ['leave-types'], queryFn: leavesApi.types });
  const invalidate = () => void qc.invalidateQueries({ queryKey: ['balances'] });

  const adjust = useMutation({
    mutationFn: (v: AdjustValues) =>
      balancesApi.adjust({
        userId: userId!,
        leaveTypeId: v.leaveTypeId,
        deltaMinutes: v.deltaMinutes,
        reason: v.reason,
        expiresAt: v.expiresAt?.format('YYYY-MM-DD'),
      }),
    onSuccess: () => {
      message.success(t('common:message.saved'));
      setAdjustOpen(false);
      form.resetFields();
      invalidate();
    },
    onError: (err) => {
      setFieldErrors(fieldErrorMap(t, err));
      message.error(describeError(t, err));
    },
  });
  const maintenance = useMutation({
    mutationFn: balancesApi.runMaintenance,
    onSuccess: (r) => {
      message.success(
        t('admin:balances.maintenanceResult', {
          granted: r.granted,
          deferred: r.deferred,
          forfeited: r.forfeited,
        }),
      );
      invalidate();
    },
    onError: (err) => message.error(describeError(t, err)),
  });

  const err = (name: string) =>
    fieldErrors[name] ? { validateStatus: 'error' as const, help: fieldErrors[name] } : {};

  const summaryCols: ColumnsType<LeaveBalanceSummary> = [
    { title: t('common:field.leaveType'), render: (_, b) => leaveTypeLabel(t, b.leaveTypeCode) },
    { title: t('leave:balance.granted'), render: (_, b) => fmtMinutes(t, b.grantedMinutes) },
    { title: t('leave:balance.used'), render: (_, b) => fmtMinutes(t, b.usedMinutes) },
    {
      title: t('leave:balance.available'),
      render: (_, b) => <strong>{fmtMinutes(t, b.availableMinutes)}</strong>,
    },
    {
      title: t('leave:balance.expiresAt'),
      render: (_, b) =>
        b.nextExpiryAt
          ? t('leave:balance.nextExpiry', {
              minutes: fmtMinutes(t, b.nextExpiryMinutes),
              date: fmtDate(b.nextExpiryAt),
            })
          : '-',
    },
  ];
  const detailCols: ColumnsType<LeaveBalanceDetail> = [
    { title: t('common:field.leaveType'), render: (_, b) => leaveTypeLabel(t, b.leaveTypeCode) },
    {
      title: t('common:field.period'),
      render: (_, b) => `${fmtDate(b.periodStart)} ~ ${fmtDate(b.periodEnd)}`,
    },
    {
      title: t('leave:balance.expiresAt'),
      dataIndex: 'expiresAt',
      render: (v: string) => fmtDate(v),
    },
    { title: t('leave:balance.granted'), render: (_, b) => fmtMinutes(t, b.grantedMinutes) },
    { title: t('leave:balance.used'), render: (_, b) => fmtMinutes(t, b.usedMinutes) },
    { title: t('leave:balance.available'), render: (_, b) => fmtMinutes(t, b.availableMinutes) },
    {
      title: t('common:field.status'),
      render: (_, b) => (
        <Space size={4}>
          <Tag>{t('leave:balance.source.' + b.source)}</Tag>
          {b.isDeferred && <Tag color="orange">{t('leave:balance.deferred')}</Tag>}
          {b.isForfeited && (
            <Tag color="red">
              {t('leave:balance.forfeited')}{' '}
              {b.forfeitedMinutes != null && fmtMinutes(t, b.forfeitedMinutes)}
            </Tag>
          )}
        </Space>
      ),
    },
  ];
  const txCols: ColumnsType<BalanceTransactionDetail> = [
    {
      title: t('common:field.date'),
      dataIndex: 'occurredAt',
      render: (v: string) => fmtDateTime(v),
    },
    { title: t('common:field.leaveType'), render: (_, x) => leaveTypeLabel(t, x.leaveTypeCode) },
    {
      title: t('common:field.type'),
      dataIndex: 'type',
      render: (v: string) => t('leave:balance.transaction.' + v),
    },
    {
      title: t('common:field.minutes'),
      // 這個世界沒有綠色：增減靠 +/- 與警示色區分，加項維持墨色
      render: (_, x) => (
        <span style={{ color: x.deltaMinutes < 0 ? 'var(--alert)' : undefined }}>
          {x.deltaMinutes > 0 ? '+' : ''}
          {fmtMinutes(t, x.deltaMinutes)}
        </span>
      ),
    },
    {
      title: t('common:field.reason'),
      dataIndex: 'reason',
      render: (v: string | null) => v ?? '-',
    },
    {
      title: t('common:field.name'),
      dataIndex: 'operatorName',
      render: (v: string | null) => v ?? '-',
    },
  ];

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Space style={{ justifyContent: 'space-between', width: '100%' }} wrap>
        <Typography.Title level={3} style={{ margin: 0 }}>
          {t('admin:balances.title')}
        </Typography.Title>
        <Space>
          <Popconfirm
            title={t('admin:balances.maintenance')}
            onConfirm={() => maintenance.mutate()}
          >
            <Button loading={maintenance.isPending}>{t('admin:balances.maintenance')}</Button>
          </Popconfirm>
          <Button
            type="primary"
            disabled={!userId}
            onClick={() => {
              setFieldErrors({});
              setAdjustOpen(true);
            }}
          >
            {t('admin:balances.adjust')}
          </Button>
        </Space>
      </Space>

      <Card>
        <UserSelect
          style={{ width: 320 }}
          placeholder={t('common:field.name')}
          value={userId}
          onChange={(v) => {
            setUserId(v);
            setTxPage(1);
          }}
          onlyActive={false}
        />
      </Card>

      {userId && (
        <>
          <Card title={t('leave:balance.title')} loading={balances.isLoading}>
            <Table
              rowKey="leaveTypeId"
              columns={summaryCols}
              dataSource={balances.data?.summary ?? []}
              pagination={false}
              size="small"
            />
            <Table
              rowKey="id"
              columns={detailCols}
              dataSource={balances.data?.balances ?? []}
              pagination={false}
              size="small"
              style={{ marginTop: 16 }}
              scroll={{ x: 900 }}
            />
          </Card>
          <Card title={t('leave:balance.history')}>
            <Table
              rowKey="id"
              loading={tx.isLoading}
              columns={txCols}
              dataSource={tx.data?.items ?? []}
              size="small"
              pagination={{
                current: txPage,
                pageSize: 20,
                total: tx.data?.total ?? 0,
                onChange: setTxPage,
                showSizeChanger: false,
              }}
              scroll={{ x: 800 }}
            />
          </Card>
        </>
      )}

      <Modal
        open={adjustOpen}
        title={t('admin:balances.adjust')}
        onCancel={() => setAdjustOpen(false)}
        onOk={() => form.submit()}
        confirmLoading={adjust.isPending}
        destroyOnHidden
      >
        <Form form={form} layout="vertical" onFinish={(v) => adjust.mutate(v)}>
          <Form.Item
            name="leaveTypeId"
            label={t('common:field.leaveType')}
            rules={[{ required: true }]}
            {...err('leaveTypeId')}
          >
            <Select
              options={(types.data ?? [])
                .filter((lt) => lt.isActive && lt.deductsBalance)
                .map((lt) => ({ value: lt.id, label: leaveTypeLabel(t, lt.code, lt.customName) }))}
            />
          </Form.Item>
          <Form.Item
            name="deltaMinutes"
            label={t('admin:balances.deltaMinutes')}
            rules={[
              { required: true },
              {
                validator: (_, v) => (v === 0 ? Promise.reject(new Error(' ')) : Promise.resolve()),
              },
            ]}
            {...err('deltaMinutes')}
          >
            <InputNumber style={{ width: '100%' }} step={60} />
          </Form.Item>
          <Form.Item name="expiresAt" label={t('admin:balances.expiresAt')} {...err('expiresAt')}>
            <DatePicker style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item
            name="reason"
            label={t('common:field.reason')}
            rules={[{ required: true, whitespace: true }]}
            {...err('reason')}
          >
            <Input.TextArea rows={3} />
          </Form.Item>
        </Form>
      </Modal>
    </Space>
  );
}
