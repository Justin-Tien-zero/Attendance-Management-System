import type { AttendanceSummary, DepartmentReportQuery } from '@ams/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { App, Button, Card, Checkbox, Select, Space, Table, Typography } from 'antd';
import type { ColumnsType, TablePaginationConfig } from 'antd/es/table';
import type { SorterResult } from 'antd/es/table/interface';
import dayjs from 'dayjs';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { departmentsApi, flattenDepartments } from '../../api/departments';
import { reportsApi } from '../../api/reports';
import { MonthPicker } from '../../components/MonthPicker';
import { describeError } from '../../lib/errors';
import { fmtMinutes } from '../../lib/format';

type SortKey = DepartmentReportQuery['sortBy'];

/** 部門月度報表：每人一列，伺服端依部門／狀態篩選並排序。 */
export function DepartmentReportPage() {
  const { t } = useTranslation(['report', 'attendance', 'common']);
  const { message } = App.useApp();
  const now = dayjs();
  const [ym, setYm] = useState({ year: now.year(), month: now.month() + 1 });
  const [departmentId, setDepartmentId] = useState<string | undefined>();
  const [includeInactive, setIncludeInactive] = useState(false);
  const [sort, setSort] = useState<{ sortBy: SortKey; sortOrder: 'asc' | 'desc' }>({
    sortBy: 'userName',
    sortOrder: 'asc',
  });

  const params = { ...ym, departmentId, includeInactive, ...sort };
  const q = useQuery({
    queryKey: ['reports', 'department', params],
    queryFn: () => reportsApi.department(params),
  });
  const departments = useQuery({
    queryKey: ['departments', 'tree', true],
    queryFn: () => departmentsApi.tree(true),
  });
  const exp = useMutation({
    mutationFn: () => reportsApi.exportDepartment(params),
    onError: (err) => message.error(describeError(t, err)),
  });

  const num = (
    key: SortKey,
    render?: (v: number) => string,
  ): ColumnsType<AttendanceSummary>[number] => ({
    title: t('attendance:summary.' + key),
    dataIndex: key,
    key,
    sorter: true,
    sortOrder: sort.sortBy === key ? (sort.sortOrder === 'asc' ? 'ascend' : 'descend') : null,
    render: (v: number) => (render ? render(v) : v),
  });
  const columns: ColumnsType<AttendanceSummary> = [
    { title: t('common:field.employeeNo'), dataIndex: 'employeeNo' },
    {
      title: t('common:field.name'),
      dataIndex: 'userName',
      key: 'userName',
      sorter: true,
      sortOrder:
        sort.sortBy === 'userName' ? (sort.sortOrder === 'asc' ? 'ascend' : 'descend') : null,
    },
    {
      title: t('common:field.department'),
      dataIndex: 'departmentName',
      render: (v: string | null) => v ?? '-',
    },
    num('expectedDays'),
    num('attendedDays'),
    num('workMinutes', (v) => fmtMinutes(t, v)),
    num('lateCount'),
    num('earlyLeaveCount'),
    num('missingPunchDays'),
    num('absentDays'),
    num('correctedDays'),
    num('leaveMinutes', (v) => fmtMinutes(t, v)),
    num('overtimeMinutes', (v) => fmtMinutes(t, v)),
  ];

  const onChange = (
    _p: TablePaginationConfig,
    _f: unknown,
    sorter: SorterResult<AttendanceSummary> | SorterResult<AttendanceSummary>[],
  ) => {
    const s = Array.isArray(sorter) ? sorter[0] : sorter;
    if (!s?.columnKey || !s.order) {
      setSort({ sortBy: 'userName', sortOrder: 'asc' });
      return;
    }
    setSort({ sortBy: s.columnKey as SortKey, sortOrder: s.order === 'ascend' ? 'asc' : 'desc' });
  };

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Space style={{ justifyContent: 'space-between', width: '100%' }} wrap>
        <Typography.Title level={3} style={{ margin: 0 }}>
          {t('report:department')}
        </Typography.Title>
        <Space wrap>
          <MonthPicker value={ym} onChange={setYm} />
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder={t('common:field.department')}
            style={{ width: 200 }}
            value={departmentId}
            onChange={setDepartmentId}
            options={flattenDepartments(departments.data ?? [])}
          />
          <Checkbox
            checked={includeInactive}
            onChange={(e) => setIncludeInactive(e.target.checked)}
          >
            {t('report:includeInactive')}
          </Checkbox>
          <Button
            onClick={() => exp.mutate()}
            loading={exp.isPending}
            title={t('report:exportHint')}
          >
            {t('common:action.export')}
          </Button>
        </Space>
      </Space>
      <Card>
        <Table
          rowKey="userId"
          size="small"
          loading={q.isLoading}
          columns={columns}
          dataSource={q.data ?? []}
          pagination={false}
          onChange={onChange}
          scroll={{ x: 1200 }}
        />
      </Card>
    </Space>
  );
}
