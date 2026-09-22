import type { AnomalyRow } from '@ams/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { App, Button, Card, DatePicker, Select, Space, Table, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs, { type Dayjs } from 'dayjs';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { departmentsApi, flattenDepartments } from '../../api/departments';
import { reportsApi } from '../../api/reports';
import { UserSelect } from '../../components/UserSelect';
import { describeError } from '../../lib/errors';
import { fmtDate, fmtMinutes, fmtTime } from '../../lib/format';

type AnomalyType = AnomalyRow['type'];
const TYPES: AnomalyType[] = ['late', 'early_leave', 'missing_punch', 'absent'];

/** 異常出勤清單：遲到／早退／缺卡／缺勤，依類型、部門、使用者與日期區間篩選。 */
export function AnomaliesPage() {
  const { t } = useTranslation(['report', 'attendance', 'common']);
  const { message } = App.useApp();
  const [range, setRange] = useState<[Dayjs, Dayjs]>([dayjs().startOf('month'), dayjs()]);
  const [types, setTypes] = useState<AnomalyType[]>([]);
  const [departmentId, setDepartmentId] = useState<string | undefined>();
  const [userId, setUserId] = useState<string | undefined>();
  const [page, setPage] = useState(1);

  const params = {
    from: range[0].format('YYYY-MM-DD'),
    to: range[1].format('YYYY-MM-DD'),
    types: types.length ? types : undefined,
    departmentId,
    userId,
  };
  const q = useQuery({
    queryKey: ['reports', 'anomalies', params, page],
    queryFn: () => reportsApi.anomalies({ ...params, page, pageSize: 50 }),
  });
  const departments = useQuery({
    queryKey: ['departments', 'tree', true],
    queryFn: () => departmentsApi.tree(true),
  });
  const exp = useMutation({
    mutationFn: () => reportsApi.exportAnomalies(params),
    onError: (err) => message.error(describeError(t, err)),
  });

  const columns: ColumnsType<AnomalyRow> = [
    { title: t('common:field.date'), dataIndex: 'date', render: (v: string) => fmtDate(v) },
    { title: t('common:field.employeeNo'), dataIndex: 'employeeNo' },
    { title: t('common:field.name'), dataIndex: 'userName' },
    {
      title: t('common:field.department'),
      dataIndex: 'departmentName',
      render: (v: string | null) => v ?? '-',
    },
    {
      title: t('common:field.type'),
      dataIndex: 'type',
      render: (v: AnomalyType) => t('report:anomalyType.' + v),
    },
    {
      title: t('attendance:clock.clockIn'),
      dataIndex: 'clockInAt',
      render: (v: string | null) => (v ? fmtTime(v) : '-'),
    },
    {
      title: t('attendance:clock.clockOut'),
      dataIndex: 'clockOutAt',
      render: (v: string | null) => (v ? fmtTime(v) : '-'),
    },
    {
      title: t('common:field.minutes'),
      dataIndex: 'deviationMinutes',
      render: (v: number | null) => (v != null ? fmtMinutes(t, v) : '-'),
    },
  ];

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Space style={{ justifyContent: 'space-between', width: '100%' }} wrap>
        <Typography.Title level={3} style={{ margin: 0 }}>
          {t('report:anomalies')}
        </Typography.Title>
        <Button onClick={() => exp.mutate()} loading={exp.isPending} title={t('report:exportHint')}>
          {t('common:action.export')}
        </Button>
      </Space>
      <Card>
        <Space wrap style={{ marginBottom: 16 }}>
          <DatePicker.RangePicker
            allowClear={false}
            value={range}
            onChange={(v) => {
              if (v?.[0] && v[1]) {
                setRange([v[0], v[1]]);
                setPage(1);
              }
            }}
          />
          <Select
            mode="multiple"
            allowClear
            placeholder={t('common:field.type')}
            style={{ minWidth: 220 }}
            value={types}
            onChange={(v) => {
              setTypes(v);
              setPage(1);
            }}
            options={TYPES.map((v) => ({ value: v, label: t('report:anomalyType.' + v) }))}
          />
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
          <UserSelect
            style={{ width: 220 }}
            placeholder={t('common:field.name')}
            value={userId}
            onChange={(v) => {
              setUserId(v);
              setPage(1);
            }}
          />
        </Space>
        <Table
          rowKey={(r) => r.userId + r.date + r.type}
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
