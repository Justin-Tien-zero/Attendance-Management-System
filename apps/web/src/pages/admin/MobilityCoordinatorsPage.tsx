import {
  DEFAULT_MOBILITY_ORIGIN,
  MOBILITY_COUNTRIES,
  type MobilityCoordinatorGrant,
  type MobilityCountry,
} from '@ams/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, Form, Popconfirm, Select, Space, Table, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useTranslation } from 'react-i18next';
import { mobilityApi } from '../../api/mobility';
import { UserSelect } from '../../components/UserSelect';
import { describeError } from '../../lib/errors';
import { fmtDateTime } from '../../lib/format';

/** 可授予承辦權限的國家：派駐國，不含派出國台灣。 */
const HOST_COUNTRIES = MOBILITY_COUNTRIES.filter((c) => c !== DEFAULT_MOBILITY_ORIGIN);

/**
 * 外派承辦權限：依國家授予與收回（僅管理者）。
 *
 * 權限獨立於管理鏈：部門主管不會自動擁有，被授權者也看不到出勤、假單等其他資料。
 */
export function MobilityCoordinatorsPage() {
  const { t } = useTranslation(['mobility', 'common']);
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [form] = Form.useForm<{ userId: string; countries: MobilityCountry[] }>();

  const grants = useQuery({
    queryKey: ['mobility', 'coordinators'],
    queryFn: mobilityApi.coordinators,
  });
  const refresh = () => void qc.invalidateQueries({ queryKey: ['mobility', 'coordinators'] });

  const grant = useMutation({
    mutationFn: async (v: { userId: string; countries: MobilityCountry[] }) => {
      for (const country of v.countries) await mobilityApi.grantCoordinator(v.userId, country);
    },
    onSuccess: () => {
      message.success(t('common:message.saved'));
      form.resetFields();
      refresh();
    },
    onError: (err) => {
      message.error(describeError(t, err));
      refresh();
    },
  });

  const revoke = useMutation({
    mutationFn: (g: MobilityCoordinatorGrant) => mobilityApi.revokeCoordinator(g.userId, g.country),
    onSuccess: () => {
      message.success(t('common:message.saved'));
      refresh();
    },
    onError: (err) => message.error(describeError(t, err)),
  });

  const columns: ColumnsType<MobilityCoordinatorGrant> = [
    {
      title: t('mobility:field.hostCountry'),
      dataIndex: 'country',
      width: 120,
      render: (v: MobilityCountry) => t('mobility:country.' + v),
    },
    { title: t('common:field.name'), dataIndex: 'name', width: 160 },
    {
      title: t('common:field.email'),
      dataIndex: 'email',
      width: 230,
      render: (v: string) => <span title={v}>{v}</span>,
    },
    {
      title: t('mobility:coordinators.grantedBy'),
      width: 140,
      render: (_, g) => g.grantedBy?.name ?? '-',
    },
    {
      title: t('mobility:coordinators.grantedAt'),
      dataIndex: 'createdAt',
      width: 150,
      render: (v: string) => fmtDateTime(v),
    },
    {
      title: t('common:field.actions'),
      width: 100,
      render: (_, g) => (
        <Popconfirm
          title={t('mobility:coordinators.revokeConfirm', {
            name: g.name,
            country: t('mobility:country.' + g.country),
          })}
          okText={t('common:action.confirm')}
          cancelText={t('common:action.cancel')}
          onConfirm={() => revoke.mutate(g)}
        >
          <Button size="small" danger>
            {t('common:action.revoke')}
          </Button>
        </Popconfirm>
      ),
    },
  ];

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Typography.Title level={3} style={{ margin: 0 }}>
        {t('mobility:coordinators.title')}
      </Typography.Title>
      <Card>
        <Alert
          type="info"
          showIcon
          message={t('mobility:coordinators.hint')}
          style={{ marginBottom: 16 }}
        />
        <Form form={form} layout="inline" onFinish={(v) => grant.mutate(v)}>
          <Form.Item
            name="userId"
            rules={[{ required: true, message: t('common:message.required') }]}
          >
            <UserSelect style={{ width: 260 }} placeholder={t('common:field.name')} />
          </Form.Item>
          <Form.Item
            name="countries"
            rules={[
              { required: true, type: 'array', min: 1, message: t('common:message.required') },
            ]}
          >
            <Select
              mode="multiple"
              style={{ width: 220 }}
              placeholder={t('mobility:field.hostCountry')}
              options={HOST_COUNTRIES.map((c) => ({ value: c, label: t('mobility:country.' + c) }))}
            />
          </Form.Item>
          <Form.Item>
            <Button type="primary" htmlType="submit" loading={grant.isPending}>
              {t('mobility:coordinators.grant')}
            </Button>
          </Form.Item>
        </Form>
      </Card>
      <Card>
        <Table
          rowKey={(g) => `${g.userId}:${g.country}`}
          loading={grants.isLoading}
          columns={columns}
          dataSource={grants.data ?? []}
          pagination={false}
          scroll={{ x: 900 }}
          locale={{ emptyText: t('mobility:coordinators.empty') }}
        />
      </Card>
    </Space>
  );
}
