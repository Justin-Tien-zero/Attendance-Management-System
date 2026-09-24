import { RequestStatus, type MissingPunchRequestDetail } from '@ams/shared';
import { useQuery } from '@tanstack/react-query';
import { Button, Card, Select, Space, Table, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';
import { missingPunchesApi } from '../../api/missingPunches';
import { StatusTag } from '../../components/StatusTag';
import { fmtDate, fmtDateTime } from '../../lib/format';

/** 我的補卡申請清單。 */
export function MissingPunchListPage() {
  const { t } = useTranslation(['attendance', 'common']);
  const navigate = useNavigate();
  const [status, setStatus] = useState<RequestStatus | undefined>();
  const [page, setPage] = useState(1);

  const params = { status, page, pageSize: 20 };
  const q = useQuery({
    queryKey: ['missing-punches', params],
    queryFn: () => missingPunchesApi.list(params),
  });

  const columns: ColumnsType<MissingPunchRequestDetail> = [
    {
      title: t('attendance:missingPunch.workDate'),
      dataIndex: 'workDate',
      render: (v: string, r) => <Link to={'/missing-punches/' + r.id}>{fmtDate(v)}</Link>,
    },
    {
      title: t('attendance:missingPunch.side.label'),
      dataIndex: 'side',
      render: (v: string) => t('attendance:missingPunch.side.' + v),
    },
    {
      title: t('attendance:missingPunch.punchTime'),
      dataIndex: 'punchAt',
      render: (v: string) => fmtDateTime(v),
    },
    { title: t('common:field.reason'), dataIndex: 'reason', ellipsis: true },
    {
      title: t('common:field.status'),
      dataIndex: 'status',
      render: (v: RequestStatus) => <StatusTag status={v} />,
    },
    {
      title: t('common:field.createdAt'),
      dataIndex: 'createdAt',
      render: (v: string) => fmtDateTime(v),
    },
  ];

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Space style={{ justifyContent: 'space-between', width: '100%' }} wrap>
        <Typography.Title level={3} style={{ margin: 0 }}>
          {t('attendance:missingPunch.my')}
        </Typography.Title>
        <Button type="primary" onClick={() => navigate('/missing-punches/new')}>
          {t('attendance:missingPunch.new')}
        </Button>
      </Space>

      <Card>
        <Space wrap style={{ marginBottom: 16 }}>
          <Select
            allowClear
            placeholder={t('common:field.status')}
            style={{ width: 160 }}
            value={status}
            onChange={(v) => {
              setStatus(v);
              setPage(1);
            }}
            options={Object.values(RequestStatus).map((s) => ({
              value: s,
              label: t('common:status.' + s),
            }))}
          />
        </Space>
        <Table<MissingPunchRequestDetail>
          rowKey="id"
          loading={q.isLoading}
          columns={columns}
          dataSource={q.data?.items ?? []}
          pagination={{
            current: page,
            pageSize: 20,
            total: q.data?.total ?? 0,
            onChange: setPage,
            showSizeChanger: false,
          }}
          scroll={{ x: 800 }}
        />
      </Card>
    </Space>
  );
}
