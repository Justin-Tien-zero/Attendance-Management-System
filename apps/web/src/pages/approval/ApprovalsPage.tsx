import { RequestType, type ApiErrorPayload, type PendingApprovalItem } from '@ams/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  App,
  Button,
  Descriptions,
  Input,
  InputNumber,
  Modal,
  Radio,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Heading, withRowLabels } from '../../components/ledger';
import { approvalsApi } from '../../api/approvals';
import { describeError, messageForError } from '../../lib/errors';
import { fmtDateTime, fmtMinutes, leaveTypeLabel } from '../../lib/format';

/** 單據類型 → 詳情頁路徑。 */
function requestPath(r: PendingApprovalItem): string {
  switch (r.requestType) {
    case RequestType.LEAVE:
      return '/leaves/' + r.requestId;
    case RequestType.OVERTIME:
      return '/overtimes/' + r.requestId;
    case RequestType.MISSING_PUNCH:
      return '/missing-punches/' + r.requestId;
  }
}

type ActionMode = 'approve' | 'reject';

/** 待簽核清單：逐筆核准/駁回、加班單可調整核准時數、批次核准，並標示代理簽核。 */
export function ApprovalsPage() {
  const { t } = useTranslation(['approval', 'leave', 'overtime', 'attendance', 'common']);
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [type, setType] = useState<RequestType | undefined>();
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string[]>([]);
  const [target, setTarget] = useState<{ item: PendingApprovalItem; mode: ActionMode } | null>(
    null,
  );
  const [comment, setComment] = useState('');
  const [approvedMinutes, setApprovedMinutes] = useState<number | null>(null);

  const q = useQuery({
    queryKey: ['approvals', 'pending', type, page],
    queryFn: () => approvalsApi.pending({ requestType: type, page, pageSize: 20 }),
  });

  const refresh = () => {
    setSelected([]);
    void qc.invalidateQueries({ queryKey: ['approvals'] });
    void qc.invalidateQueries({ queryKey: ['leaves'] });
    void qc.invalidateQueries({ queryKey: ['overtimes'] });
  };

  const act = useMutation({
    mutationFn: async () => {
      if (!target) return;
      const trimmed = comment.trim() || undefined;
      if (target.mode === 'reject')
        return approvalsApi.reject(target.item.stepId, { comment: comment.trim() });
      const adjusted =
        target.item.requestType === RequestType.OVERTIME &&
        approvedMinutes !== null &&
        approvedMinutes !== target.item.minutes
          ? approvedMinutes
          : undefined;
      return approvalsApi.approve(target.item.stepId, {
        comment: trimmed,
        approvedMinutes: adjusted,
      });
    },
    onSuccess: () => {
      message.success(t('common:message.saved'));
      setTarget(null);
      refresh();
    },
    onError: (err) => message.error(describeError(t, err)),
  });

  const batch = useMutation({
    mutationFn: () => approvalsApi.batchApprove(selected),
    onSuccess: (res) => {
      message.info(
        t('approval:action.batchResult', { ok: res.succeeded.length, fail: res.failed.length }),
      );
      res.failed
        .slice(0, 3)
        .forEach((f) =>
          message.warning(
            messageForError(t, { code: f.code, params: f.params } as ApiErrorPayload),
          ),
        );
      refresh();
    },
    onError: (err) => message.error(describeError(t, err)),
  });

  const open = (item: PendingApprovalItem, mode: ActionMode) => {
    setTarget({ item, mode });
    setComment('');
    setApprovedMinutes(item.minutes);
  };

  const columns: ColumnsType<PendingApprovalItem> = [
    {
      title: t('common:field.type'),
      width: 150,
      render: (_, r) => (
        <Space size={4}>
          <Link to={requestPath(r)}>{t('approval:requestType.' + r.requestType)}</Link>
          {r.requestType === RequestType.LEAVE && r.leaveTypeCode && (
            <Tag>{leaveTypeLabel(t, r.leaveTypeCode)}</Tag>
          )}
          {r.isDelegated && <Tag color="purple">{t('approval:delegated')}</Tag>}
        </Space>
      ),
    },
    {
      title: t('common:field.name'),
      width: 200,
      // 姓名加部門可能超長。截斷並把全文留在 title：溢出會疊印到下一欄，
      // 比折行更難讀，而時間戳這種欄位則寧可加寬也不截。
      render: (_, r) => {
        const full = r.requesterName + (r.departmentName ? ` / ${r.departmentName}` : '');
        return (
          <span className="wb-truncate" title={full}>
            {full}
          </span>
        );
      },
    },
    {
      title: t('common:field.startAt'),
      width: 150,
      // 補卡沒有期間概念，改顯示補卡日期與側別
      render: (_, r) =>
        r.requestType === RequestType.MISSING_PUNCH && r.workDate
          ? r.workDate + '（' + t('attendance:missingPunch.side.' + r.missingPunchSide) + '）'
          : fmtDateTime(r.startAt),
    },
    {
      title: t('common:field.endAt'),
      dataIndex: 'endAt',
      width: 140,
      render: (v: string) => fmtDateTime(v),
    },
    {
      title: t('common:field.minutes'),
      dataIndex: 'minutes',
      width: 84,
      render: (v: number) => fmtMinutes(t, v),
    },
    {
      title: t('common:field.progress'),
      width: 84,
      render: (_, r) => t('approval:progress', { step: r.stepOrder, total: r.totalSteps }),
    },
    {
      title: t('common:field.createdAt'),
      width: 150,
      render: (_, r) => (
        <Space direction="vertical" size={0}>
          <span>{fmtDateTime(r.submittedAt)}</span>
          {r.onBehalfOfName && (
            <Typography.Text type="secondary">
              {t('approval:onBehalfOf', { name: r.onBehalfOfName })}
            </Typography.Text>
          )}
        </Space>
      ),
    },
    {
      title: t('common:field.actions'),
      // 釘在右緣：表格寬過畫面時，主管仍然看得到也按得到，不必先捲動
      fixed: 'right' as const,
      width: 150,
      render: (_, r) => (
        <Space>
          <Button type="primary" size="small" onClick={() => open(r, 'approve')}>
            {t('common:action.approve')}
          </Button>
          <Button danger size="small" onClick={() => open(r, 'reject')}>
            {t('common:action.reject')}
          </Button>
        </Space>
      ),
    },
  ];

  const isOvertime = target?.item.requestType === RequestType.OVERTIME;
  const adjusted =
    isOvertime && approvedMinutes !== null && approvedMinutes !== target?.item.minutes;
  const okDisabled = target?.mode === 'reject' ? !comment.trim() : adjusted && !comment.trim();

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Space style={{ justifyContent: 'space-between', width: '100%' }} wrap>
        <Heading level={1}>
          {t('approval:title')}{' '}
          {q.data ? <Tag>{t('approval:count', { count: q.data.total })}</Tag> : null}
        </Heading>
        <Space>
          <Radio.Group
            value={type ?? 'all'}
            onChange={(e) => {
              setType(e.target.value === 'all' ? undefined : e.target.value);
              setPage(1);
            }}
          >
            <Radio.Button value="all">{t('common:all')}</Radio.Button>
            <Radio.Button value={RequestType.LEAVE}>{t('approval:requestType.leave')}</Radio.Button>
            <Radio.Button value={RequestType.OVERTIME}>
              {t('approval:requestType.overtime')}
            </Radio.Button>
            <Radio.Button value={RequestType.MISSING_PUNCH}>
              {t('approval:requestType.missing_punch')}
            </Radio.Button>
          </Radio.Group>
          <Button
            type="primary"
            disabled={selected.length === 0}
            loading={batch.isPending}
            onClick={() => batch.mutate()}
          >
            {t('approval:action.batchApprove')} ({selected.length})
          </Button>
        </Space>
      </Space>

      <Table<PendingApprovalItem>
        rowKey="stepId"
        loading={q.isLoading}
        columns={withRowLabels(columns)}
        dataSource={q.data?.items ?? []}
        locale={{ emptyText: t('approval:empty') }}
        rowSelection={{
          selectedRowKeys: selected,
          onChange: (keys) => setSelected(keys as string[]),
        }}
        pagination={{
          current: page,
          pageSize: 20,
          total: q.data?.total ?? 0,
          onChange: setPage,
          showSizeChanger: false,
        }}
        scroll={{ x: 900 }}
      />

      <Modal
        open={!!target}
        title={
          target?.mode === 'reject'
            ? t('approval:action.rejectTitle')
            : t('approval:action.approveTitle')
        }
        onCancel={() => setTarget(null)}
        onOk={() => act.mutate()}
        okButtonProps={{ danger: target?.mode === 'reject', disabled: okDisabled }}
        confirmLoading={act.isPending}
        destroyOnHidden
      >
        {target && (
          <Space direction="vertical" style={{ width: '100%' }}>
            <Descriptions column={1} size="small">
              <Descriptions.Item label={t('common:field.name')}>
                {target.item.requesterName}
              </Descriptions.Item>
              <Descriptions.Item label={t('common:field.startAt')}>
                {fmtDateTime(target.item.startAt)}
              </Descriptions.Item>
              <Descriptions.Item label={t('common:field.endAt')}>
                {fmtDateTime(target.item.endAt)}
              </Descriptions.Item>
              <Descriptions.Item label={t('common:field.minutes')}>
                {fmtMinutes(t, target.item.minutes)}
              </Descriptions.Item>
            </Descriptions>
            {isOvertime && target.mode === 'approve' && (
              <Space direction="vertical" size={2} style={{ width: '100%' }}>
                <Typography.Text>{t('approval:action.adjustMinutes')}</Typography.Text>
                <InputNumber
                  min={1}
                  max={target.item.minutes}
                  value={approvedMinutes}
                  onChange={setApprovedMinutes}
                  style={{ width: '100%' }}
                />
                {adjusted && (
                  <Typography.Text type="warning">
                    {t('approval:action.adjustHint')}
                  </Typography.Text>
                )}
              </Space>
            )}
            <Input.TextArea
              rows={3}
              placeholder={
                target.mode === 'reject'
                  ? t('approval:action.commentRequired')
                  : t('common:field.comment')
              }
              value={comment}
              onChange={(e) => setComment(e.target.value)}
            />
          </Space>
        )}
      </Modal>
    </Space>
  );
}
