import {
  ALL_MOBILITY_CASE_STATUSES,
  DEFAULT_MOBILITY_ORIGIN,
  MOBILITY_COUNTRIES,
  Role,
  type CreateMobilityCaseInput,
  type MobilityCaseListQuery,
  type MobilityCaseStatus,
  type MobilityCaseSummary,
  type MobilityCountry,
} from '@ams/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  App,
  Button,
  Card,
  Checkbox,
  Form,
  Input,
  Modal,
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';
import { mobilityApi } from '../../api/mobility';
import { useAuth } from '../../auth/AuthContext';
import { describeError } from '../../lib/errors';
import { fmtHostDate, hostTimezoneOf } from './display';

/** 承辦人可處理的派駐國：管理者為全部（派出國台灣除外），其餘為被授予的國家。 */
function useCoordinatedCountries(): MobilityCountry[] {
  const { user } = useAuth();
  return useMemo(() => {
    if (!user) return [];
    const all = user.role === Role.ADMIN ? MOBILITY_COUNTRIES : user.mobilityCoordinatorCountries;
    return all.filter((c) => c !== DEFAULT_MOBILITY_ORIGIN);
  }, [user]);
}

/** 外派案件總覽：逾期、卡關、即將到期的數量與篩選。 */
export function MobilityCasesPage() {
  const { t } = useTranslation(['mobility', 'common']);
  const countries = useCoordinatedCountries();
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState<MobilityCaseListQuery>({ status: 'active' });

  const cases = useQuery({
    queryKey: ['mobility', 'cases', query],
    queryFn: () => mobilityApi.cases(query),
  });

  const flag = (key: 'overdue' | 'blocked' | 'dueSoon') => (
    <Checkbox
      checked={!!query[key]}
      onChange={(e) => setQuery((q) => ({ ...q, [key]: e.target.checked || undefined }))}
    >
      {t(`mobility:cases.filter.${key}`)}
    </Checkbox>
  );

  const count = (value: number, color: string) =>
    value > 0 ? <Tag color={color}>{value}</Tag> : <span className="wb-muted">0</span>;

  const columns: ColumnsType<MobilityCaseSummary> = [
    {
      title: t('mobility:field.assignee'),
      width: 200,
      render: (_, c) => (
        <Link to={`/mobility/cases/${c.id}`}>
          {c.assignee.name} <span className="wb-muted">({c.assignee.employeeNo})</span>
        </Link>
      ),
    },
    {
      title: t('mobility:field.route'),
      width: 150,
      render: (_, c) =>
        `${t('mobility:country.' + c.originCountry)} → ${t('mobility:country.' + c.hostCountry)}`,
    },
    {
      title: t('mobility:field.cohort'),
      dataIndex: 'cohort',
      width: 120,
      render: (v: string | null) => v ?? '-',
    },
    {
      title: t('common:field.status'),
      dataIndex: 'status',
      width: 100,
      render: (v: MobilityCaseStatus) => (
        <Tag color={v === 'active' ? 'processing' : 'default'}>{t('mobility:caseStatus.' + v)}</Tag>
      ),
    },
    {
      title: t('mobility:field.openTasks'),
      width: 90,
      align: 'right',
      render: (_, c) => c.counts.open,
    },
    {
      title: t('mobility:derived.overdue'),
      width: 90,
      align: 'right',
      render: (_, c) => count(c.counts.overdue, 'error'),
    },
    {
      title: t('mobility:taskStatus.blocked'),
      width: 90,
      align: 'right',
      render: (_, c) => count(c.counts.blocked, 'warning'),
    },
    {
      title: t('mobility:derived.dueSoon'),
      width: 100,
      align: 'right',
      render: (_, c) => count(c.counts.dueSoon, 'gold'),
    },
    // 到期時間點以派駐地的日期呈現，時區標示與明細頁一樣直接寫在日期下方，不藏在滑鼠提示裡
    {
      title: t('mobility:field.nextDue'),
      dataIndex: 'nextDueAt',
      width: 150,
      render: (v: string | null, c) =>
        v ? (
          <Space direction="vertical" size={2}>
            <span>{fmtHostDate(v, hostTimezoneOf(c.hostCountry))}</span>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {t('mobility:timeZone.' + c.hostCountry)}
            </Typography.Text>
          </Space>
        ) : (
          '-'
        ),
    },
  ];

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Space style={{ width: '100%', justifyContent: 'space-between' }} wrap>
        <Typography.Title level={3} style={{ margin: 0 }}>
          {t('mobility:cases.title')}
        </Typography.Title>
        <Button type="primary" onClick={() => setCreating(true)}>
          {t('mobility:cases.create')}
        </Button>
      </Space>
      <Card>
        <Space wrap style={{ marginBottom: 16 }}>
          <Select
            allowClear
            placeholder={t('mobility:field.hostCountry')}
            style={{ width: 160 }}
            value={query.hostCountry}
            onChange={(v?: MobilityCountry) => setQuery((q) => ({ ...q, hostCountry: v }))}
            options={countries.map((c) => ({ value: c, label: t('mobility:country.' + c) }))}
          />
          <Select
            allowClear
            placeholder={t('common:field.status')}
            style={{ width: 140 }}
            value={query.status}
            onChange={(v?: MobilityCaseStatus) => setQuery((q) => ({ ...q, status: v }))}
            options={ALL_MOBILITY_CASE_STATUSES.map((s) => ({
              value: s,
              label: t('mobility:caseStatus.' + s),
            }))}
          />
          {flag('overdue')}
          {flag('blocked')}
          {flag('dueSoon')}
        </Space>
        <Table
          rowKey="id"
          loading={cases.isLoading}
          columns={columns}
          dataSource={cases.data ?? []}
          pagination={false}
          scroll={{ x: 1100 }}
          locale={{ emptyText: t('mobility:cases.empty') }}
        />
      </Card>
      <CreateCaseModal open={creating} countries={countries} onClose={() => setCreating(false)} />
    </Space>
  );
}

function CreateCaseModal({
  open,
  countries,
  onClose,
}: {
  open: boolean;
  countries: MobilityCountry[];
  onClose: () => void;
}) {
  const { t } = useTranslation(['mobility', 'common']);
  const { message } = App.useApp();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [form] = Form.useForm<CreateMobilityCaseInput>();

  const users = useQuery({
    queryKey: ['mobility', 'assignable-users'],
    queryFn: mobilityApi.assignableUsers,
    enabled: open,
  });

  const create = useMutation({
    mutationFn: (input: CreateMobilityCaseInput) => mobilityApi.createCase(input),
    onSuccess: (created) => {
      message.success(t('common:message.created'));
      void qc.invalidateQueries({ queryKey: ['mobility', 'cases'] });
      form.resetFields();
      onClose();
      navigate(`/mobility/cases/${created.id}`);
    },
    onError: (err) => message.error(describeError(t, err)),
  });

  return (
    <Modal
      open={open}
      title={t('mobility:cases.create')}
      okText={t('common:action.create')}
      cancelText={t('common:action.cancel')}
      confirmLoading={create.isPending}
      onCancel={onClose}
      onOk={() => form.submit()}
      destroyOnHidden
    >
      <Form
        form={form}
        layout="vertical"
        onFinish={(v) =>
          create.mutate({
            ...v,
            originCountry: DEFAULT_MOBILITY_ORIGIN,
            cohort: v.cohort || undefined,
          })
        }
      >
        <Form.Item
          name="assigneeId"
          label={t('mobility:field.assignee')}
          rules={[{ required: true, message: t('common:message.required') }]}
        >
          <Select
            showSearch
            optionFilterProp="label"
            loading={users.isLoading}
            options={(users.data ?? []).map((u) => ({
              value: u.id,
              label: `${u.name} (${u.employeeNo})${u.departmentName ? ' · ' + u.departmentName : ''}`,
            }))}
          />
        </Form.Item>
        <Form.Item
          name="hostCountry"
          label={t('mobility:field.hostCountry')}
          rules={[{ required: true, message: t('common:message.required') }]}
        >
          <Select
            options={countries.map((c) => ({ value: c, label: t('mobility:country.' + c) }))}
          />
        </Form.Item>
        <Form.Item name="cohort" label={t('mobility:field.cohort')}>
          <Input maxLength={100} placeholder={t('mobility:cases.cohortHint')} />
        </Form.Item>
      </Form>
    </Modal>
  );
}
