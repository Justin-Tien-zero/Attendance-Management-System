import {
  MobilityTaskAction,
  type MobilityMember,
  type MobilityTask,
  type MobilityTaskAction as Action,
} from '@ams/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  App,
  Button,
  Dropdown,
  Form,
  Input,
  Modal,
  Space,
  Table,
  Tag,
  Tooltip,
  Typography,
  Upload,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { mobilityApi } from '../../api/mobility';
import { describeError } from '../../lib/errors';
import { fmtDateTime } from '../../lib/format';
import {
  actionsFor,
  canUpload,
  fmtHostDue,
  stepText,
  TASK_STATUS_COLORS,
  type Viewer,
} from './display';

/** 收進「更多」選單的例外處理動作。 */
const SECONDARY_ACTIONS: readonly Action[] = [
  MobilityTaskAction.BLOCK,
  MobilityTaskAction.NOT_APPLICABLE,
];

/**
 * 一個事件展開出的待辦。
 *
 * 到期時間以派駐地時區呈現並標示時區；「等待中」與「逾期」是讀取時推導的狀態，
 * 與存入的狀態並列顯示——卡關的待辦仍可能逾期，兩個標籤會同時出現。
 */
export function TaskTable({
  tasks,
  members,
  hostCountry,
  hostTimezone,
  viewer,
}: {
  tasks: MobilityTask[];
  members: MobilityMember[];
  hostCountry: string;
  hostTimezone: string;
  viewer: Viewer;
}) {
  const { t, i18n } = useTranslation(['mobility', 'common']);
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [blocking, setBlocking] = useState<MobilityTask | null>(null);

  const refresh = () => void qc.invalidateQueries({ queryKey: ['mobility'] });
  const memberName = (id: string | null) =>
    id ? (members.find((m) => m.id === id)?.name ?? '-') : t('mobility:scope.household');

  const act = useMutation({
    mutationFn: ({
      task,
      action,
      reason,
    }: {
      task: MobilityTask;
      action: Action;
      reason?: string;
    }) => mobilityApi.taskAction(task.id, { action, ...(reason ? { reason } : {}) }),
    onSuccess: () => {
      message.success(t('common:message.saved'));
      setBlocking(null);
      refresh();
    },
    onError: (err) => message.error(describeError(t, err)),
  });

  const upload = useMutation({
    mutationFn: ({ task, file }: { task: MobilityTask; file: File }) =>
      mobilityApi.uploadEvidence(task.id, file),
    onSuccess: () => {
      message.success(t('mobility:evidence.uploaded'));
      refresh();
    },
    onError: (err) => message.error(describeError(t, err)),
  });

  /** 完成鈕在可預期會被拒絕時先停用並說明原因；伺服端仍會再檢查一次。 */
  const completeBlocker = (task: MobilityTask): string | null => {
    if (task.isWaiting) return t('mobility:task.waitingHint');
    if (task.step.requiresEvidence && task.evidence.length === 0)
      return t('mobility:task.evidenceHint');
    return null;
  };

  const actionButton = (task: MobilityTask, action: Action) => {
    const blocker = action === MobilityTaskAction.COMPLETE ? completeBlocker(task) : null;
    const button = (
      <Button
        size="small"
        type={action === MobilityTaskAction.COMPLETE ? 'primary' : 'default'}
        disabled={!!blocker}
        loading={
          act.isPending && act.variables?.task.id === task.id && act.variables.action === action
        }
        onClick={() =>
          action === MobilityTaskAction.BLOCK ? setBlocking(task) : act.mutate({ task, action })
        }
      >
        {t('mobility:action.' + action)}
      </Button>
    );
    // 停用的按鈕不觸發滑鼠事件，Tooltip 要掛在外層 span 才顯示得出來
    return blocker ? (
      <Tooltip key={action} title={blocker}>
        <span>{button}</span>
      </Tooltip>
    ) : (
      <span key={action}>{button}</span>
    );
  };

  const columns: ColumnsType<MobilityTask> = [
    {
      title: t('mobility:field.step'),
      width: 240,
      className: 'wb-wrap',
      render: (_, task) => {
        const text = stepText(task.step.texts, i18n.language);
        return (
          <Space direction="vertical" size={2}>
            <Typography.Text strong delete={task.status === 'superseded'}>
              {text?.title ?? task.step.code}
            </Typography.Text>
            {text?.description && (
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {text.description}
              </Typography.Text>
            )}
            {task.step.legalBasis && (
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {t('mobility:field.legalBasis')}：{task.step.legalBasis}
              </Typography.Text>
            )}
          </Space>
        );
      },
    },
    {
      title: t('mobility:field.member'),
      dataIndex: 'memberId',
      width: 100,
      className: 'wb-wrap',
      render: (v: string | null) => memberName(v),
    },
    {
      title: t('mobility:field.due'),
      width: 150,
      render: (_, task) => (
        <Space direction="vertical" size={2}>
          <span>{fmtHostDue(task.dueAt, task.step.offsetUnit, hostTimezone)}</span>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {t('mobility:timeZone.' + hostCountry)}
            {' · '}
            {t('mobility:deadlineKind.' + task.step.deadlineKind)}
          </Typography.Text>
        </Space>
      ),
    },
    {
      title: t('mobility:field.owner'),
      width: 90,
      className: 'wb-wrap',
      render: (_, task) => t('mobility:owner.' + task.step.owner),
    },
    {
      title: t('common:field.status'),
      width: 150,
      className: 'wb-wrap',
      render: (_, task) => (
        <Space direction="vertical" size={2}>
          <Space size={4} wrap>
            <Tag color={TASK_STATUS_COLORS[task.status]}>
              {t('mobility:taskStatus.' + task.status)}
            </Tag>
            {task.isWaiting && <Tag>{t('mobility:derived.waiting')}</Tag>}
            {task.isOverdue && <Tag color="error">{t('mobility:derived.overdue')}</Tag>}
          </Space>
          {task.blockedReason && (
            <Typography.Text type="warning" style={{ fontSize: 12 }}>
              {task.blockedReason}
            </Typography.Text>
          )}
        </Space>
      ),
    },
    {
      title: t('mobility:field.evidence'),
      width: 150,
      className: 'wb-wrap',
      render: (_, task) => (
        <Space direction="vertical" size={2}>
          {task.evidence.map((e) => (
            <a
              key={e.id}
              href={mobilityApi.evidenceUrl(e.id)}
              title={e.fileName}
              style={{ overflowWrap: 'anywhere' }}
            >
              {e.fileName}
            </a>
          ))}
          {canUpload(task, viewer) && (
            <Upload
              showUploadList={false}
              customRequest={({ file }) => upload.mutate({ task, file: file as File })}
            >
              <Button
                size="small"
                loading={upload.isPending && upload.variables?.task.id === task.id}
              >
                {t('common:action.upload')}
              </Button>
            </Upload>
          )}
          {task.step.requiresEvidence && task.evidence.length === 0 && (
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {t('mobility:evidence.required')}
            </Typography.Text>
          )}
        </Space>
      ),
    },
    {
      title: t('common:field.actions'),
      width: 170,
      render: (_, task) => {
        const actions = actionsFor(task, viewer);
        // 常用的推進動作直接顯示；卡關與不適用是例外處理，收進「更多」以免欄位過寬
        const inline = actions.filter((a) => !SECONDARY_ACTIONS.includes(a));
        const more = actions.filter((a) => SECONDARY_ACTIONS.includes(a));
        return (
          <Space size={4} wrap>
            {inline.map((action) => actionButton(task, action))}
            {more.length > 0 && (
              <Dropdown
                trigger={['click']}
                menu={{
                  items: more.map((action) => ({
                    key: action,
                    label: t('mobility:action.' + action),
                  })),
                  onClick: ({ key }) =>
                    key === MobilityTaskAction.BLOCK
                      ? setBlocking(task)
                      : act.mutate({ task, action: key as Action }),
                }}
              >
                <Button size="small">{t('mobility:task.more')}</Button>
              </Dropdown>
            )}
          </Space>
        );
      },
    },
  ];

  return (
    <>
      <Table
        rowKey="id"
        size="small"
        columns={columns}
        dataSource={tasks}
        pagination={false}
        tableLayout="fixed"
        scroll={{ x: 1050 }}
        expandable={{
          rowExpandable: (task) => task.activities.length > 0,
          expandedRowRender: (task) => <ActivityLog task={task} />,
        }}
      />
      <BlockReasonModal
        task={blocking}
        loading={act.isPending}
        onCancel={() => setBlocking(null)}
        onSubmit={(reason) =>
          blocking && act.mutate({ task: blocking, action: MobilityTaskAction.BLOCK, reason })
        }
      />
    </>
  );
}

function ActivityLog({ task }: { task: MobilityTask }) {
  const { t } = useTranslation(['mobility']);
  return (
    <ul style={{ margin: 0, paddingLeft: 20 }}>
      {task.activities.map((a) => (
        <li key={a.id}>
          {fmtDateTime(a.createdAt)} · {a.actor?.name ?? t('mobility:activity.system')} ·{' '}
          {a.fromStatus ? t('mobility:taskStatus.' + a.fromStatus) + ' → ' : ''}
          {t('mobility:taskStatus.' + a.toStatus)}
          {a.reason ? `（${a.reason}）` : ''}
        </li>
      ))}
    </ul>
  );
}

function BlockReasonModal({
  task,
  loading,
  onCancel,
  onSubmit,
}: {
  task: MobilityTask | null;
  loading: boolean;
  onCancel: () => void;
  onSubmit: (reason: string) => void;
}) {
  const { t } = useTranslation(['mobility', 'common']);
  const [form] = Form.useForm<{ reason: string }>();
  return (
    <Modal
      open={!!task}
      title={t('mobility:action.block')}
      okText={t('common:action.confirm')}
      cancelText={t('common:action.cancel')}
      confirmLoading={loading}
      onCancel={onCancel}
      onOk={() => form.submit()}
      destroyOnHidden
    >
      <Form form={form} layout="vertical" onFinish={(v) => onSubmit(v.reason.trim())}>
        <Form.Item
          name="reason"
          label={t('mobility:task.blockReason')}
          rules={[{ required: true, whitespace: true, message: t('common:message.required') }]}
        >
          <Input.TextArea rows={3} maxLength={500} showCount />
        </Form.Item>
      </Form>
    </Modal>
  );
}
