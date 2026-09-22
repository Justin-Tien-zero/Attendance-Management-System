import { PlusOutlined } from '@ant-design/icons';
import { Role, type LeaveRequestDetail, type RequestStatus } from '@ams/shared';
import { useQuery } from '@tanstack/react-query';
import { Button, Select, Space, Table, Tabs, Typography } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { leavesApi } from '../../api/leaves';
import { useAuth } from '../../auth/AuthContext';
import { DeputyStatusTag, StatusTag } from '../../components/StatusTag';
import { fmtDateTime, fmtMinutes, leaveTypeLabel } from '../../lib/format';

const STATUSES = ['pending', 'approved', 'rejected', 'cancelled'] as const;

function LeaveTable({ scope }: { scope: 'me' | 'team' }) {
  const { t } = useTranslation(['leave', 'common']);
  const { user } = useAuth();
  const [status, setStatus] = useState<RequestStatus | undefined>();
  const [page, setPage] = useState(1);
  const params = { ...(scope === 'me' ? { userId: user?.id } : {}), status, page, pageSize: 20 };
  const q = useQuery({
    queryKey: ['leaves', scope, params],
    queryFn: () => leavesApi.list(params),
  });

  return (
    <Space direction="vertical" style={{ width: '100%' }}>
      <Select
        allowClear
        placeholder={t('common:field.status')}
        style={{ minWidth: 140 }}
        value={status}
        onChange={setStatus}
        options={STATUSES.map((s) => ({ value: s, label: t('common:status.' + s) }))}
      />
      <Table<LeaveRequestDetail>
        rowKey="id"
        size="small"
        loading={q.isLoading}
        dataSource={q.data?.items ?? []}
        pagination={{ current: page, pageSize: 20, total: q.data?.total ?? 0, onChange: setPage }}
        columns={[
          ...(scope === 'team' ? [{ title: t('common:field.name'), dataIndex: 'userName' }] : []),
          {
            title: t('common:field.leaveType'),
            dataIndex: 'leaveTypeCode',
            render: (c: string) => leaveTypeLabel(t, c),
          },
          {
            title: t('leave:unit.label'),
            dataIndex: 'unit',
            render: (u: string) => t('leave:unit.' + u),
          },
          { title: t('common:field.startAt'), dataIndex: 'startAt', render: fmtDateTime },
          { title: t('common:field.endAt'), dataIndex: 'endAt', render: fmtDateTime },
          {
            title: t('common:field.minutes'),
            dataIndex: 'totalMinutes',
            render: (m: number) => fmtMinutes(t, m),
          },
          {
            title: t('common:field.status'),
            dataIndex: 'status',
            render: (s: string) => <StatusTag status={s} />,
          },
          {
            title: t('common:field.deputy'),
            render: (_: unknown, r: LeaveRequestDetail) =>
              r.deputyName ? (
                <Space>
                  {r.deputyName}
                  <DeputyStatusTag status={r.deputyStatus} />
                </Space>
              ) : (
                '-'
              ),
          },
          {
            title: '',
            render: (_: unknown, r: LeaveRequestDetail) => (
              <Link to={'/leaves/' + r.id}>{t('common:action.view')}</Link>
            ),
          },
        ]}
      />
    </Space>
  );
}

export function LeaveListPage() {
  const { t } = useTranslation(['leave', 'common']);
  const { user } = useAuth();
  const canSeeTeam = user?.isManager || user?.role === Role.ADMIN;
  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Space style={{ justifyContent: 'space-between', width: '100%' }}>
        <Typography.Title level={3} style={{ margin: 0 }}>
          {t('leave:title')}
        </Typography.Title>
        <Link to="/leaves/new">
          <Button type="primary" icon={<PlusOutlined />}>
            {t('leave:new')}
          </Button>
        </Link>
      </Space>
      <Tabs
        items={[
          { key: 'me', label: t('leave:my'), children: <LeaveTable scope="me" /> },
          ...(canSeeTeam
            ? [
                {
                  key: 'team',
                  label: t('attendance:list.department', { ns: 'attendance' }),
                  children: <LeaveTable scope="team" />,
                },
              ]
            : []),
        ]}
      />
    </Space>
  );
}
