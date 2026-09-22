import { PlusOutlined } from '@ant-design/icons';
import {
  Role,
  type CompensationType,
  type OvertimeRequestDetail,
  type RequestStatus,
} from '@ams/shared';
import { useQuery } from '@tanstack/react-query';
import { Button, Select, Space, Table, Tabs, Typography } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { overtimesApi } from '../../api/overtimes';
import { useAuth } from '../../auth/AuthContext';
import { StatusTag } from '../../components/StatusTag';
import { fmtDateTime, fmtMinutes } from '../../lib/format';

const STATUSES = ['pending', 'approved', 'rejected', 'cancelled', 'revoked'] as const;

function OvertimeTable({ scope }: { scope: 'me' | 'team' }) {
  const { t } = useTranslation(['overtime', 'common']);
  const { user } = useAuth();
  const [status, setStatus] = useState<RequestStatus | undefined>();
  const [compensationType, setCompensationType] = useState<CompensationType | undefined>();
  const [page, setPage] = useState(1);
  const params = {
    ...(scope === 'me' ? { userId: user?.id } : {}),
    status,
    compensationType,
    page,
    pageSize: 20,
  };
  const q = useQuery({
    queryKey: ['overtimes', scope, params],
    queryFn: () => overtimesApi.list(params),
  });
  const comp = (c: string) => t('overtime:compensation.' + c);

  return (
    <Space direction="vertical" style={{ width: '100%' }}>
      <Space>
        <Select
          allowClear
          placeholder={t('common:field.status')}
          style={{ minWidth: 140 }}
          value={status}
          onChange={setStatus}
          options={STATUSES.map((s) => ({ value: s, label: t('common:status.' + s) }))}
        />
        <Select
          allowClear
          placeholder={t('overtime:compensation.label')}
          style={{ minWidth: 140 }}
          value={compensationType}
          onChange={setCompensationType}
          options={[
            { value: 'comp_off', label: comp('comp_off') },
            { value: 'payment', label: comp('payment') },
          ]}
        />
      </Space>
      <Table<OvertimeRequestDetail>
        rowKey="id"
        size="small"
        loading={q.isLoading}
        dataSource={q.data?.items ?? []}
        pagination={{ current: page, pageSize: 20, total: q.data?.total ?? 0, onChange: setPage }}
        columns={[
          ...(scope === 'team' ? [{ title: t('common:field.name'), dataIndex: 'userName' }] : []),
          { title: t('common:field.date'), dataIndex: 'workDate' },
          { title: t('common:field.startAt'), dataIndex: 'startAt', render: fmtDateTime },
          { title: t('common:field.endAt'), dataIndex: 'endAt', render: fmtDateTime },
          {
            title: t('overtime:form.requestedMinutes'),
            dataIndex: 'requestedMinutes',
            render: (m: number) => fmtMinutes(t, m),
          },
          {
            title: t('overtime:form.approvedMinutes'),
            dataIndex: 'approvedMinutes',
            render: (m: number | null) => fmtMinutes(t, m) || '-',
          },
          { title: t('overtime:compensation.label'), dataIndex: 'compensationType', render: comp },
          {
            title: t('common:field.status'),
            dataIndex: 'status',
            render: (s: string) => <StatusTag status={s} />,
          },
          {
            title: '',
            render: (_: unknown, r: OvertimeRequestDetail) => (
              <Link to={'/overtimes/' + r.id}>{t('common:action.view')}</Link>
            ),
          },
        ]}
      />
    </Space>
  );
}

export function OvertimeListPage() {
  const { t } = useTranslation(['overtime', 'attendance', 'common']);
  const { user } = useAuth();
  const canSeeTeam = user?.isManager || user?.role === Role.ADMIN;
  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Space style={{ justifyContent: 'space-between', width: '100%' }}>
        <Typography.Title level={3} style={{ margin: 0 }}>
          {t('overtime:title')}
        </Typography.Title>
        <Link to="/overtimes/new">
          <Button type="primary" icon={<PlusOutlined />}>
            {t('overtime:new')}
          </Button>
        </Link>
      </Space>
      <Tabs
        items={[
          { key: 'me', label: t('overtime:my'), children: <OvertimeTable scope="me" /> },
          ...(canSeeTeam
            ? [
                {
                  key: 'team',
                  label: t('attendance:list.department'),
                  children: <OvertimeTable scope="team" />,
                },
              ]
            : []),
        ]}
      />
    </Space>
  );
}
