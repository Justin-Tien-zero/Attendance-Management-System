import {
  MobilityAnchorEvent,
  MobilityCaseStatus,
  type MobilityCaseDetail,
  type MobilityEvent,
} from '@ams/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  App,
  Button,
  Card,
  Checkbox,
  DatePicker,
  Descriptions,
  Empty,
  Form,
  Input,
  Modal,
  Popconfirm,
  Result,
  Select,
  Space,
  Spin,
  Tag,
  TimePicker,
  Typography,
} from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import { mobilityApi } from '../../api/mobility';
import { describeError, extractApiError, messageForError } from '../../lib/errors';
import type { Viewer } from './display';
import { TaskTable } from './TaskTable';

/**
 * 案件明細：成員 × 事件的時間軸。
 *
 * 每個事件一張卡片，列出它展開的待辦；同一位成員的抵達與住址變更依日期排在一起，
 * 已被取代的待辦仍留在原本的事件下，讓人看得出它被哪一次搬家取代。
 */
export function MobilityCaseDetailPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation(['mobility', 'common']);
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [dialog, setDialog] = useState<'member' | 'event' | MobilityEvent | null>(null);

  const q = useQuery({
    queryKey: ['mobility', 'case', id],
    queryFn: () => mobilityApi.caseDetail(id),
  });

  const setStatus = useMutation({
    mutationFn: (status: MobilityCaseStatus) => mobilityApi.updateCase(id, { status }),
    onSuccess: () => {
      message.success(t('common:message.saved'));
      void qc.invalidateQueries({ queryKey: ['mobility'] });
    },
    onError: (err) => message.error(describeError(t, err)),
  });

  if (q.isLoading) return <Spin />;
  if (q.isError || !q.data) {
    const payload = extractApiError(q.error);
    return (
      <Result
        status={payload?.code === 'forbidden' ? '403' : '404'}
        subTitle={payload ? messageForError(t, payload) : t('common:message.networkError')}
        extra={<Link to="/mobility/cases">{t('common:action.back')}</Link>}
      />
    );
  }

  const c = q.data;
  const active = c.status === MobilityCaseStatus.ACTIVE;
  // 注意 typeof null === 'object'：只有真的選了某個事件才算修正模式
  const editingEvent = dialog !== null && typeof dialog === 'object' ? dialog : null;
  const viewer: Viewer = {
    canCoordinate: c.canCoordinate,
    viewerIsAssignee: c.viewerIsAssignee,
    caseActive: active,
  };
  // 外派者本人可以自行登錄住址變更；其餘事件與成員只有承辦人能異動
  const canRecordEvent = active && (c.canCoordinate || c.viewerIsAssignee);

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Space style={{ width: '100%', justifyContent: 'space-between' }} wrap>
        <Space align="center" wrap>
          <Link to="/mobility/cases">← {t('mobility:cases.title')}</Link>
          <Typography.Title level={3} style={{ margin: 0 }}>
            {c.assignee.name}
          </Typography.Title>
          <Tag color={active ? 'processing' : 'default'}>
            {t('mobility:caseStatus.' + c.status)}
          </Tag>
        </Space>
        <Space wrap>
          {c.canCoordinate && active && (
            <Button onClick={() => setDialog('member')}>{t('mobility:member.add')}</Button>
          )}
          {canRecordEvent && (
            <Button type="primary" onClick={() => setDialog('event')}>
              {t('mobility:event.record')}
            </Button>
          )}
          {c.canCoordinate && (
            <Popconfirm
              title={t(active ? 'mobility:case.closeConfirm' : 'mobility:case.reopenConfirm')}
              okText={t('common:action.confirm')}
              cancelText={t('common:action.cancel')}
              onConfirm={() =>
                setStatus.mutate(active ? MobilityCaseStatus.CLOSED : MobilityCaseStatus.ACTIVE)
              }
            >
              <Button loading={setStatus.isPending}>
                {t(active ? 'mobility:case.close' : 'mobility:case.reopen')}
              </Button>
            </Popconfirm>
          )}
        </Space>
      </Space>

      <Card>
        <Descriptions size="small" column={{ xs: 1, md: 3 }}>
          <Descriptions.Item label={t('mobility:field.route')}>
            {t('mobility:country.' + c.originCountry)} → {t('mobility:country.' + c.hostCountry)}
          </Descriptions.Item>
          <Descriptions.Item label={t('mobility:field.timeZone')}>
            {t('mobility:timeZone.' + c.hostCountry)}（{c.hostTimezone}）
          </Descriptions.Item>
          <Descriptions.Item label={t('mobility:field.cohort')}>
            {c.cohort ?? '-'}
          </Descriptions.Item>
          <Descriptions.Item label={t('mobility:field.members')}>
            <Space size={4} wrap>
              {c.members.map((m) => (
                <Tag key={m.id}>
                  {t('mobility:relation.' + m.relation)} {m.name}
                </Tag>
              ))}
            </Space>
          </Descriptions.Item>
          <Descriptions.Item label={t('mobility:field.taskCounts')}>
            <Space size={4} wrap>
              <Tag>
                {t('mobility:field.openTasks')} {c.counts.open}
              </Tag>
              {c.counts.overdue > 0 && (
                <Tag color="error">
                  {t('mobility:derived.overdue')} {c.counts.overdue}
                </Tag>
              )}
              {c.counts.blocked > 0 && (
                <Tag color="warning">
                  {t('mobility:taskStatus.blocked')} {c.counts.blocked}
                </Tag>
              )}
              {c.counts.dueSoon > 0 && (
                <Tag color="gold">
                  {t('mobility:derived.dueSoon')} {c.counts.dueSoon}
                </Tag>
              )}
            </Space>
          </Descriptions.Item>
        </Descriptions>
      </Card>

      {c.events.length === 0 ? (
        <Card>
          <Empty description={t('mobility:event.none')} />
        </Card>
      ) : (
        c.events.map((event) => (
          <EventCard
            key={event.id}
            detail={c}
            event={event}
            viewer={viewer}
            onEdit={c.canCoordinate && active ? () => setDialog(event) : undefined}
          />
        ))
      )}

      <AddMemberModal caseId={c.id} open={dialog === 'member'} onClose={() => setDialog(null)} />
      <EventModal
        detail={c}
        editing={editingEvent}
        open={dialog === 'event' || editingEvent !== null}
        onClose={() => setDialog(null)}
      />
    </Space>
  );
}

function EventCard({
  detail,
  event,
  viewer,
  onEdit,
}: {
  detail: MobilityCaseDetail;
  event: MobilityEvent;
  viewer: Viewer;
  onEdit?: () => void;
}) {
  const { t } = useTranslation(['mobility', 'common']);
  const tasks = useMemo(
    () => detail.tasks.filter((task) => task.eventId === event.id),
    [detail.tasks, event.id],
  );
  const names = event.memberIds
    .map((mid) => detail.members.find((m) => m.id === mid)?.name)
    .filter(Boolean)
    .join('、');

  return (
    <Card
      title={
        <Space wrap>
          <span>{t('mobility:anchorEvent.' + event.type)}</span>
          <span>
            {event.occurredOn}
            {event.occurredTime ? ' ' + event.occurredTime : ''}
          </span>
          <Typography.Text type="secondary">{names}</Typography.Text>
        </Space>
      }
      extra={
        <Space wrap>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {t('mobility:event.version', { date: event.effectiveFrom })}
          </Typography.Text>
          {onEdit && (
            <Button size="small" onClick={onEdit}>
              {t('common:action.edit')}
            </Button>
          )}
        </Space>
      }
    >
      <TaskTable
        tasks={tasks}
        members={detail.members}
        hostCountry={detail.hostCountry}
        hostTimezone={detail.hostTimezone}
        viewer={viewer}
      />
    </Card>
  );
}

function AddMemberModal({
  caseId,
  open,
  onClose,
}: {
  caseId: string;
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation(['mobility', 'common']);
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [form] = Form.useForm<{ relation: 'spouse' | 'child'; name: string }>();

  const add = useMutation({
    mutationFn: (v: { relation: 'spouse' | 'child'; name: string }) =>
      mobilityApi.addMember(caseId, v),
    onSuccess: () => {
      message.success(t('common:message.created'));
      void qc.invalidateQueries({ queryKey: ['mobility'] });
      onClose();
    },
    onError: (err) => message.error(describeError(t, err)),
  });

  return (
    <Modal
      open={open}
      title={t('mobility:member.add')}
      okText={t('common:action.create')}
      cancelText={t('common:action.cancel')}
      confirmLoading={add.isPending}
      onCancel={onClose}
      onOk={() => form.submit()}
      destroyOnHidden
    >
      <Form
        form={form}
        layout="vertical"
        initialValues={{ relation: 'spouse' }}
        onFinish={(v) => add.mutate({ ...v, name: v.name.trim() })}
      >
        <Form.Item name="relation" label={t('mobility:field.relation')}>
          <Select
            options={(['spouse', 'child'] as const).map((r) => ({
              value: r,
              label: t('mobility:relation.' + r),
            }))}
          />
        </Form.Item>
        <Form.Item
          name="name"
          label={t('common:field.name')}
          rules={[{ required: true, whitespace: true, message: t('common:message.required') }]}
        >
          <Input maxLength={100} />
        </Form.Item>
        {/* 成員只記姓名與關係：證件號碼不進系統，只記手續狀態與證明文件 */}
        <Typography.Text type="secondary">{t('mobility:member.noIdNumbers')}</Typography.Text>
      </Form>
    </Modal>
  );
}

/** `HH:mm` → 只用到時分的 Dayjs（TimePicker 的值）。 */
function timeOfDay(hhmm: string): Dayjs {
  const [h, m] = hhmm.split(':').map(Number);
  return dayjs()
    .hour(h ?? 0)
    .minute(m ?? 0)
    .second(0);
}

interface EventFormValues {
  type: MobilityAnchorEvent;
  occurredOn: Dayjs;
  occurredTime: Dayjs | null;
  memberIds: string[];
}

/** 登錄事件；傳入 editing 時為修正既有事件，只能改日期與時刻。 */
function EventModal({
  detail,
  editing,
  open,
  onClose,
}: {
  detail: MobilityCaseDetail;
  editing: MobilityEvent | null;
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation(['mobility', 'common']);
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [form] = Form.useForm<EventFormValues>();
  // 外派者本人只能登錄住址變更
  const types = detail.canCoordinate
    ? [MobilityAnchorEvent.ARRIVAL, MobilityAnchorEvent.ADDRESS_CHANGE]
    : [MobilityAnchorEvent.ADDRESS_CHANGE];

  const save = useMutation({
    mutationFn: async (v: EventFormValues): Promise<void> => {
      const occurredOn = v.occurredOn.format('YYYY-MM-DD');
      const occurredTime = v.occurredTime ? v.occurredTime.format('HH:mm') : null;
      if (editing) {
        await mobilityApi.updateEvent(detail.id, editing.id, { occurredOn, occurredTime });
      } else {
        await mobilityApi.createEvent(detail.id, {
          type: v.type,
          occurredOn,
          occurredTime,
          memberIds: v.memberIds,
        });
      }
    },
    onSuccess: () => {
      message.success(t('common:message.saved'));
      void qc.invalidateQueries({ queryKey: ['mobility'] });
      onClose();
    },
    onError: (err) => message.error(describeError(t, err)),
  });

  const initialValues: Partial<EventFormValues> = editing
    ? {
        type: editing.type,
        occurredOn: dayjs(editing.occurredOn),
        occurredTime: editing.occurredTime ? timeOfDay(editing.occurredTime) : null,
        memberIds: editing.memberIds,
      }
    : { type: types[0], occurredTime: null, memberIds: detail.members.map((m) => m.id) };

  return (
    <Modal
      open={open}
      title={t(editing ? 'mobility:event.edit' : 'mobility:event.record')}
      okText={t('common:action.save')}
      cancelText={t('common:action.cancel')}
      confirmLoading={save.isPending}
      onCancel={onClose}
      onOk={() => form.submit()}
      destroyOnHidden
    >
      <Form
        form={form}
        layout="vertical"
        initialValues={initialValues}
        onFinish={(v) => save.mutate(v)}
        preserve={false}
      >
        <Form.Item name="type" label={t('common:field.type')}>
          <Select
            disabled={!!editing}
            options={types.map((type) => ({
              value: type,
              label: t('mobility:anchorEvent.' + type),
            }))}
          />
        </Form.Item>
        <Space wrap>
          <Form.Item
            name="occurredOn"
            label={t('mobility:event.occurredOn', {
              zone: t('mobility:timeZone.' + detail.hostCountry),
            })}
            rules={[{ required: true, message: t('common:message.required') }]}
          >
            <DatePicker />
          </Form.Item>
          <Form.Item name="occurredTime" label={t('mobility:event.occurredTime')}>
            <TimePicker format="HH:mm" minuteStep={5} />
          </Form.Item>
        </Space>
        <Form.Item
          name="memberIds"
          label={t('mobility:field.members')}
          rules={[{ required: true, type: 'array', min: 1, message: t('common:message.required') }]}
        >
          <Checkbox.Group
            disabled={!!editing}
            options={detail.members.map((m) => ({
              value: m.id,
              label: `${t('mobility:relation.' + m.relation)} ${m.name}`,
            }))}
          />
        </Form.Item>
        <Typography.Text type="secondary">{t('mobility:event.hint')}</Typography.Text>
      </Form>
    </Modal>
  );
}
