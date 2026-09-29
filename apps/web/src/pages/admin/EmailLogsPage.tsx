import type { EmailLogDetail } from '@ams/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, Input, Select, Space, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { emailLogsApi } from '../../api/admin';
import { describeError } from '../../lib/errors';
import { fmtDateTime } from '../../lib/format';

/** 寄送紀錄：依收件者／狀態篩選，失敗項目可重送。清單永不包含郵件正文。 */
export function EmailLogsPage() {
  const { t } = useTranslation(['admin', 'common']);
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [recipient, setRecipient] = useState('');
  const [status, setStatus] = useState<'sent' | 'failed' | undefined>();
  const [page, setPage] = useState(1);

  const params = { recipient: recipient || undefined, status, page, pageSize: 20 };
  const q = useQuery({
    queryKey: ['email-logs', params],
    queryFn: () => emailLogsApi.list(params),
  });

  const resend = useMutation({
    mutationFn: (id: string) => emailLogsApi.resend(id),
    onSuccess: () => {
      message.success(t('admin:users.resent'));
      void qc.invalidateQueries({ queryKey: ['email-logs'] });
    },
    onError: (err) => message.error(describeError(t, err)),
  });

  const columns: ColumnsType<EmailLogDetail> = [
    {
      title: t('common:field.createdAt'),
      dataIndex: 'createdAt',
      width: 150,
      render: (v: string) => fmtDateTime(v),
    },
    // 信箱與模板名都可能長過欄寬。欄寬寫明、值截斷，全文留在 title：
    // 不寫寬度時 AntD 會平均分配，長值就印到隔壁欄上疊成兩層字
    {
      title: t('admin:emailLogs.recipient'),
      dataIndex: 'recipient',
      width: 230,
      render: (v: string) => <span title={v}>{v}</span>,
    },
    {
      title: t('admin:emailLogs.template'),
      dataIndex: 'template',
      width: 210,
      render: (v: string, l) => (
        <Space size={4} title={v + ' / ' + l.locale}>
          <code>{v}</code>
          <Tag>{l.locale}</Tag>
        </Space>
      ),
    },
    {
      title: t('common:field.status'),
      dataIndex: 'status',
      width: 100,
      render: (v: string) => (
        <Tag color={v === 'sent' ? 'green' : 'red'}>{t('common:status.' + v)}</Tag>
      ),
    },
    {
      title: t('admin:emailLogs.sentAt'),
      dataIndex: 'sentAt',
      width: 150,
      render: (v: string | null) => (v ? fmtDateTime(v) : '-'),
    },
    {
      title: t('admin:emailLogs.error'),
      dataIndex: 'errorMessage',
      width: 200,
      render: (v: string | null) => (v ? <span title={v}>{v}</span> : '-'),
    },
    {
      title: t('common:field.actions'),
      width: 110,
      render: (_, l) =>
        l.status === 'failed' && (
          <Button
            size="small"
            loading={resend.isPending && resend.variables === l.id}
            onClick={() => resend.mutate(l.id)}
          >
            {t('common:action.resend')}
          </Button>
        ),
    },
  ];

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Typography.Title level={3} style={{ margin: 0 }}>
        {t('admin:emailLogs.title')}
      </Typography.Title>
      <Card>
        <Alert
          type="info"
          showIcon
          message={t('admin:emailLogs.resendHint')}
          style={{ marginBottom: 16 }}
        />
        <Space wrap style={{ marginBottom: 16 }}>
          <Input.Search
            allowClear
            placeholder={t('admin:emailLogs.recipient')}
            style={{ width: 260 }}
            onSearch={(v) => {
              setRecipient(v);
              setPage(1);
            }}
          />
          <Select
            allowClear
            placeholder={t('common:field.status')}
            style={{ width: 140 }}
            value={status}
            onChange={(v) => {
              setStatus(v);
              setPage(1);
            }}
            options={[
              { value: 'sent', label: t('common:status.sent') },
              { value: 'failed', label: t('common:status.failed') },
            ]}
          />
        </Space>
        <Table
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
          scroll={{ x: 1150 }}
        />
      </Card>
    </Space>
  );
}
