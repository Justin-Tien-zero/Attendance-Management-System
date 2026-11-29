import type { ShiftTransitionRuleDetail, WorkScheduleDetail } from '@ams/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Popconfirm, Select, Space, Table, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { shiftsApi } from '../../api/shifts';
import { Heading } from '../../components/ledger';
import { describeError } from '../../lib/errors';

const { Text } = Typography;

/**
 * 換班銜接限制：「前一日班別 → 隔日班別」的禁止組合。
 *
 * 只影響此後送出的調班，不會讓既有的調班失效；重複的組合由伺服端拒絕。
 */
export function ShiftTransitionRules({ schedules }: { schedules: WorkScheduleDetail[] }) {
  const { t } = useTranslation(['shift', 'common']);
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [from, setFrom] = useState<string>();
  const [to, setTo] = useState<string>();

  const q = useQuery({ queryKey: ['shift-transition-rules'], queryFn: shiftsApi.transitionRules });
  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['shift-transition-rules'] });
    // 班表的「使用中」計數包含禁止組合
    void qc.invalidateQueries({ queryKey: ['schedules'] });
  };

  const add = useMutation({
    mutationFn: () => shiftsApi.createTransitionRule({ fromScheduleId: from!, toScheduleId: to! }),
    onSuccess: () => {
      message.success(t('common:message.saved'));
      setFrom(undefined);
      setTo(undefined);
      invalidate();
    },
    onError: (err) => message.error(describeError(t, err)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => shiftsApi.removeTransitionRule(id),
    onSuccess: () => {
      message.success(t('common:message.deleted'));
      invalidate();
    },
    onError: (err) => message.error(describeError(t, err)),
  });

  const options = schedules.map((s) => ({
    value: s.id,
    label: s.code ? `${s.code} ${s.name}` : s.name,
  }));
  const columns: ColumnsType<ShiftTransitionRuleDetail> = [
    {
      title: t('shift:rules.from'),
      key: 'from',
      render: (_, r) => r.fromCode ?? r.fromName,
    },
    {
      title: t('shift:rules.to'),
      key: 'to',
      render: (_, r) => r.toCode ?? r.toName,
    },
    {
      title: '',
      key: 'actions',
      align: 'right',
      render: (_, r) => (
        <Popconfirm title={t('shift:rules.confirmDelete')} onConfirm={() => remove.mutate(r.id)}>
          <Button size="small" danger>
            {t('common:action.delete')}
          </Button>
        </Popconfirm>
      ),
    },
  ];

  return (
    <section className="wb-shifts">
      <div>
        <Heading>{t('shift:rules.title')}</Heading>
        <Text type="secondary">{t('shift:rules.hint')}</Text>
      </div>
      <Space wrap>
        <Select
          aria-label={t('shift:rules.from')}
          placeholder={t('shift:rules.from')}
          style={{ minWidth: 180 }}
          value={from}
          onChange={setFrom}
          options={options}
        />
        <Select
          aria-label={t('shift:rules.to')}
          placeholder={t('shift:rules.to')}
          style={{ minWidth: 180 }}
          value={to}
          onChange={setTo}
          options={options}
        />
        <Button
          type="primary"
          disabled={!from || !to}
          loading={add.isPending}
          onClick={() => add.mutate()}
        >
          {t('shift:rules.add')}
        </Button>
      </Space>
      <Table
        rowKey="id"
        size="small"
        loading={q.isLoading}
        columns={columns}
        dataSource={q.data ?? []}
        pagination={false}
        locale={{ emptyText: t('shift:rules.empty') }}
      />
    </section>
  );
}
