import { AttendanceStatus, MissingPunchSide, Role, type AttendanceRecordDetail } from '@ams/shared';
import { useQuery } from '@tanstack/react-query';
import { Button, DatePicker, Select, Space, Table, Tabs, Tag } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { Heading, withRowLabels } from '../../components/ledger';
import { attendanceApi } from '../../api/attendance';
import { departmentsApi, flattenDepartments } from '../../api/departments';
import { useAuth } from '../../auth/AuthContext';
import { AttendanceStatusTag } from '../../components/StatusTag';
import { UserSelect } from '../../components/UserSelect';
import { fmtMinutes, fmtTime } from '../../lib/format';
import { AdjustAttendanceModal } from './AdjustAttendanceModal';

const ATTENDANCE_STATUSES = [
  'normal',
  'late',
  'early_leave',
  'late_and_early_leave',
  'missing_punch',
  'non_working_day',
];

function useColumns(showUser: boolean) {
  const { t } = useTranslation(['attendance', 'common']);
  return [
    { title: t('common:field.date'), dataIndex: 'workDate', width: 120 },
    ...(showUser ? [{ title: t('common:field.name'), dataIndex: 'userName', width: 120 }] : []),
    {
      title: t('attendance:clock.clockIn'),
      dataIndex: 'clockInAt',
      render: (v: string | null) => fmtTime(v),
    },
    {
      title: t('attendance:clock.clockOut'),
      dataIndex: 'clockOutAt',
      render: (v: string | null) => fmtTime(v),
    },
    {
      title: t('attendance:clock.workMinutes'),
      dataIndex: 'workMinutes',
      render: (v: number | null) => fmtMinutes(t, v),
    },
    {
      title: t('common:field.status'),
      dataIndex: 'status',
      render: (v: string) => <AttendanceStatusTag status={v} />,
    },
    {
      title: '',
      dataIndex: 'isManuallyAdjusted',
      width: 90,
      render: (v: boolean) => (v ? <Tag>{t('attendance:list.adjusted')}</Tag> : null),
    },
    { title: t('attendance:list.ip'), dataIndex: 'clockInIp', width: 130 },
  ];
}

function MyAttendance() {
  const [range, setRange] = useState<[Dayjs, Dayjs]>([
    dayjs().startOf('month'),
    dayjs().endOf('month'),
  ]);
  const from = range[0].format('YYYY-MM-DD');
  const to = range[1].format('YYYY-MM-DD');
  const q = useQuery({
    queryKey: ['attendance', 'me', from, to],
    queryFn: () => attendanceApi.mine(from, to),
  });
  const columns = useColumns(false);
  const navigate = useNavigate();
  const { t } = useTranslation(['attendance', 'common']);

  return (
    <Space direction="vertical" style={{ width: '100%' }}>
      <DatePicker.RangePicker
        value={range}
        onChange={(v) => v && v[0] && v[1] && setRange([v[0], v[1]])}
        allowClear={false}
      />
      <Table
        rowKey="id"
        size="small"
        loading={q.isLoading}
        dataSource={q.data ?? []}
        columns={withRowLabels([
          ...columns,
          {
            title: t('common:field.actions'),
            width: 120,
            // 缺卡的日子才需要補卡；帶入日期與缺少的那一側，使用者不必重填
            render: (_: unknown, r: AttendanceRecordDetail) =>
              r.status === AttendanceStatus.MISSING_PUNCH ? (
                <Button
                  size="small"
                  onClick={() =>
                    navigate(
                      `/missing-punches/new?workDate=${r.workDate}&side=${
                        r.clockInAt ? MissingPunchSide.CLOCK_OUT : MissingPunchSide.CLOCK_IN
                      }`,
                    )
                  }
                >
                  {t('attendance:missingPunch.new')}
                </Button>
              ) : null,
          },
        ])}
        pagination={false}
      />
    </Space>
  );
}

function TeamAttendance() {
  const { t } = useTranslation(['attendance', 'common']);
  const { user } = useAuth();
  const [range, setRange] = useState<[Dayjs, Dayjs]>([
    dayjs().startOf('month'),
    dayjs().endOf('month'),
  ]);
  const [userId, setUserId] = useState<string | undefined>();
  const [departmentId, setDepartmentId] = useState<string | undefined>();
  const [status, setStatus] = useState<AttendanceStatus | undefined>();
  const [page, setPage] = useState(1);
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [adjustInitial, setAdjustInitial] = useState<{ userId?: string; workDate?: string }>();

  const from = range[0].format('YYYY-MM-DD');
  const to = range[1].format('YYYY-MM-DD');
  const params = { from, to, userId, departmentId, status, page, pageSize: 20 };
  const q = useQuery({
    queryKey: ['attendance', 'list', params],
    queryFn: () => attendanceApi.list(params),
  });
  const depts = useQuery({ queryKey: ['departments'], queryFn: () => departmentsApi.tree() });
  const isAdmin = user?.role === Role.ADMIN;
  const columns = useColumns(true);

  return (
    <Space direction="vertical" style={{ width: '100%' }}>
      <Space wrap>
        <DatePicker.RangePicker
          value={range}
          onChange={(v) => v && v[0] && v[1] && setRange([v[0], v[1]])}
          allowClear={false}
        />
        <Select
          allowClear
          placeholder={t('common:field.department')}
          style={{ minWidth: 160 }}
          value={departmentId}
          onChange={setDepartmentId}
          options={flattenDepartments(depts.data ?? [])}
        />
        {isAdmin && (
          <UserSelect
            placeholder={t('common:field.name')}
            style={{ minWidth: 200 }}
            value={userId}
            onChange={setUserId}
          />
        )}
        <Select
          allowClear
          placeholder={t('common:field.status')}
          style={{ minWidth: 140 }}
          value={status}
          onChange={setStatus}
          options={ATTENDANCE_STATUSES.map((s) => ({
            value: s,
            label: t('attendance:status.' + s),
          }))}
        />
        {isAdmin && (
          <Button
            type="primary"
            onClick={() => {
              setAdjustInitial(undefined);
              setAdjustOpen(true);
            }}
          >
            {t('attendance:adjust.title')}
          </Button>
        )}
      </Space>
      <Table<AttendanceRecordDetail>
        rowKey="id"
        size="small"
        loading={q.isLoading}
        dataSource={q.data?.items ?? []}
        columns={withRowLabels([
          ...columns,
          ...(isAdmin
            ? [
                {
                  title: t('common:field.actions'),
                  render: (_: unknown, r: AttendanceRecordDetail) => (
                    <a
                      onClick={() => {
                        setAdjustInitial({ userId: r.userId, workDate: r.workDate });
                        setAdjustOpen(true);
                      }}
                    >
                      {t('common:action.edit')}
                    </a>
                  ),
                },
              ]
            : []),
        ])}
        pagination={{
          current: page,
          pageSize: 20,
          total: q.data?.total ?? 0,
          onChange: setPage,
          showTotal: (n) => t('common:message.total', { count: n }),
        }}
      />
      {isAdmin && (
        <AdjustAttendanceModal
          open={adjustOpen}
          onClose={() => setAdjustOpen(false)}
          initial={adjustInitial}
        />
      )}
    </Space>
  );
}

export function AttendancePage() {
  const { t } = useTranslation(['attendance', 'common']);
  const { user } = useAuth();
  const canSeeTeam = user?.isManager || user?.role === Role.ADMIN;

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Heading level={1}>{t('attendance:list.title')}</Heading>
      <Tabs
        items={[
          { key: 'me', label: t('attendance:list.my'), children: <MyAttendance /> },
          ...(canSeeTeam
            ? [
                {
                  key: 'team',
                  label: t('attendance:list.department'),
                  children: <TeamAttendance />,
                },
              ]
            : []),
        ]}
      />
    </Space>
  );
}
