import type { BalanceOverviewRow } from '@ams/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { App, Button, Card, InputNumber, Select, Space, Table, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { departmentsApi, flattenDepartments } from '../../api/departments';
import { leavesApi } from '../../api/leaves';
import { reportsApi } from '../../api/reports';
import { describeError } from '../../lib/errors';
import { fmtDate, fmtMinutes, leaveTypeLabel } from '../../lib/format';

/** 假別額度總覽：每人每假別一列，可篩選部門、假別與「N 天內到期」。 */
export function BalanceOverviewPage() {
  const { t } = useTranslation(['report', 'leave', 'common']);
  const { message } = App.useApp();
  const [departmentId, setDepartmentId] = useState<string | undefined>();
  const [leaveTypeId, setLeaveTypeId] = useState<string | undefined>();
  const [expiringWithinDays, setExpiring] = useState<number | undefined>();
  const [page, setPage] = useState(1);

  const params = { departmentId, leaveTypeId, expiringWithinDays };
  const q = useQuery({
    queryKey: ['reports', 'balances', params, page],
    queryFn: () => reportsApi.balances({ ...params, page, pageSize: 50 }),
  });
  const departments = useQuery({
    queryKey: ['departments', 'tree', true],
    queryFn: () => departmentsApi.tree(true),
  });
  const types = useQuery({ queryKey: ['leave-types'], queryFn: leavesApi.types });
  const exp = useMutation({
    mutationFn: () => reportsApi.exportBalances(params),
    onError: (err) => message.error(describeError(t, err)),
  });

  const columns: ColumnsType<BalanceOverviewRow> = [
    { title: t('common:field.employeeNo'), dataIndex: 'employeeNo' },
    { title: t('common:field.name'), dataIndex: 'userName' },
    {
      title: t('common:field.department'),
      dataIndex: 'departmentName',
      render: (v: string | null) => v ?? '-',
    },
    {
      title: t('common:field.leaveType'),
      dataIndex: 'leaveTypeCode',
      render: (v: string) => leaveTypeLabel(t, v),
    },
    {
      title: t('leave:balance.granted'),
      dataIndex: 'grantedMinutes',
      render: (v: number) => fmtMinutes(t, v),
    },
    {
      title: t('leave:balance.used'),
      dataIndex: 'usedMinutes',
      render: (v: number) => fmtMinutes(t, v),
    },
    {
      title: t('leave:balance.available'),
      dataIndex: 'availableMinutes',
      render: (v: number) => <strong>{fmtMinutes(t, v)}</strong>,
    },
    {
      title: t('leave:balance.expiresAt'),
      render: (_, r) =>
        r.nextExpiryAt ? `${fmtMinutes(t, r.expiringMinutes)} · ${fmtDate(r.nextExpiryAt)}` : '-',
    },
  ];

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Space style={{ justifyContent: 'space-between', width: '100%' }} wrap>
        <Typography.Title level={3} style={{ margin: 0 }}>
          {t('report:balances')}
        </Typography.Title>
        <Button onClick={() => exp.mutate()} loading={exp.isPending} title={t('report:exportHint')}>
          {t('common:action.export')}
        </Button>
      </Space>
      <Card>
        <Space wrap style={{ marginBottom: 16 }}>
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder={t('common:field.department')}
            style={{ width: 200 }}
            value={departmentId}
            onChange={(v) => {
              setDepartmentId(v);
              setPage(1);
            }}
            options={flattenDepartments(departments.data ?? [])}
          />
          <Select
            allowClear
            placeholder={t('common:field.leaveType')}
            style={{ width: 180 }}
            value={leaveTypeId}
            onChange={(v) => {
              setLeaveTypeId(v);
              setPage(1);
            }}
            options={(types.data ?? [])
              .filter((lt) => lt.deductsBalance)
              .map((lt) => ({ value: lt.id, label: leaveTypeLabel(t, lt.code, lt.customName) }))}
          />
          <Space size={4}>
            <InputNumber
              min={1}
              max={365}
              style={{ width: 100 }}
              value={expiringWithinDays}
              onChange={(v) => {
                setExpiring(v ?? undefined);
                setPage(1);
              }}
            />
            <span>{t('report:expiringWithin', { days: expiringWithinDays ?? 'N' })}</span>
          </Space>
        </Space>
        <Table
          rowKey={(r) => r.userId + r.leaveTypeCode}
          size="small"
          loading={q.isLoading}
          columns={columns}
          dataSource={q.data?.items ?? []}
          pagination={{
            current: page,
            pageSize: 50,
            total: q.data?.total ?? 0,
            onChange: setPage,
            showSizeChanger: false,
          }}
          scroll={{ x: 900 }}
        />
      </Card>
    </Space>
  );
}
