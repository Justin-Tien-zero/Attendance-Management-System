import type { Weekday, WorkScheduleDetail, WorkScheduleInput } from '@ams/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  App,
  Button,
  Card,
  Checkbox,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Space,
  Switch,
  Table,
  Tag,
  TimePicker,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs, { type Dayjs } from 'dayjs';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { schedulesApi } from '../../api/admin';
import { describeError, fieldErrorMap } from '../../lib/errors';
import { fmtMinutes } from '../../lib/format';
import { ShiftTransitionRules } from './ShiftTransitionRules';

interface Values {
  name: string;
  /** 班別代碼。報表與儀表板依此分組，留空者歸入未指派 */
  code?: string | null;
  startTime: Dayjs;
  endTime: Dayjs;
  breakStartTime: Dayjs;
  breakEndTime: Dayjs;
  lateGraceMinutes: number;
  earlyLeaveGraceMinutes: number;
  workdays: Weekday[];
  isDefault: boolean;
}

const WEEKDAYS: Weekday[] = [1, 2, 3, 4, 5, 6, 0];

/** 班表管理。預設班表與已被使用的班表不可刪除，由伺服端回傳錯誤代碼。 */
export function SchedulesPage() {
  const { t } = useTranslation(['admin', 'common']);
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [form] = Form.useForm<Values>();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<WorkScheduleDetail | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const q = useQuery({ queryKey: ['schedules'], queryFn: schedulesApi.list });
  const invalidate = () => void qc.invalidateQueries({ queryKey: ['schedules'] });

  useEffect(() => {
    if (!open) return;
    setFieldErrors({});
    if (editing) {
      form.setFieldsValue({
        ...editing,
        startTime: dayjs(editing.startTime, 'HH:mm'),
        endTime: dayjs(editing.endTime, 'HH:mm'),
        breakStartTime: dayjs(editing.breakStartTime, 'HH:mm'),
        breakEndTime: dayjs(editing.breakEndTime, 'HH:mm'),
      });
    } else {
      form.resetFields();
      form.setFieldsValue({
        startTime: dayjs('09:00', 'HH:mm'),
        endTime: dayjs('18:00', 'HH:mm'),
        breakStartTime: dayjs('12:00', 'HH:mm'),
        breakEndTime: dayjs('13:00', 'HH:mm'),
        lateGraceMinutes: 0,
        earlyLeaveGraceMinutes: 0,
        workdays: [1, 2, 3, 4, 5],
        isDefault: false,
      });
    }
  }, [open, editing, form]);

  const save = useMutation({
    mutationFn: async (v: Values) => {
      const input: WorkScheduleInput = {
        ...v,
        startTime: v.startTime.format('HH:mm'),
        endTime: v.endTime.format('HH:mm'),
        breakStartTime: v.breakStartTime.format('HH:mm'),
        breakEndTime: v.breakEndTime.format('HH:mm'),
      };
      if (editing) await schedulesApi.update(editing.id, input);
      else await schedulesApi.create(input);
    },
    onSuccess: () => {
      message.success(t('common:message.saved'));
      setOpen(false);
      invalidate();
    },
    onError: (err) => {
      setFieldErrors(fieldErrorMap(t, err));
      message.error(describeError(t, err));
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => schedulesApi.remove(id),
    onSuccess: () => {
      message.success(t('common:message.deleted'));
      invalidate();
    },
    onError: (err) => message.error(describeError(t, err)),
  });

  const err = (name: string) =>
    fieldErrors[name] ? { validateStatus: 'error' as const, help: fieldErrors[name] } : {};

  const columns: ColumnsType<WorkScheduleDetail> = [
    {
      title: t('common:field.entityName'),
      render: (_, s) => (
        <Space size={4}>
          {s.name}
          {s.isDefault && <Tag color="blue">{t('admin:schedules.isDefault')}</Tag>}
        </Space>
      ),
    },
    { title: t('admin:schedules.code'), dataIndex: 'code', render: (v: string | null) => v ?? '—' },
    { title: t('admin:schedules.startTime'), dataIndex: 'startTime' },
    { title: t('admin:schedules.endTime'), dataIndex: 'endTime' },
    {
      title: t('admin:schedules.breakWindow'),
      render: (_, sc) =>
        sc.breakMinutes > 0
          ? `${sc.breakStartTime} ~ ${sc.breakEndTime}（${sc.breakMinutes}`.concat(
              t('common:unit.minutes', { count: sc.breakMinutes }).replace(/^\d+\s*/, ''),
              '）',
            )
          : t('admin:schedules.noBreak'),
    },
    { title: t('admin:schedules.lateGrace'), dataIndex: 'lateGraceMinutes' },
    { title: t('admin:schedules.earlyLeaveGrace'), dataIndex: 'earlyLeaveGraceMinutes' },
    {
      title: t('admin:schedules.workdays'),
      render: (_, s) => s.workdays.map((d) => t('common:weekday.' + d)).join(' '),
    },
    {
      title: t('admin:schedules.dailyWorkMinutes'),
      render: (_, s) => fmtMinutes(t, s.dailyWorkMinutes),
    },
    {
      title: t('common:field.status'),
      render: (_, s) => t('admin:schedules.assigned', { count: s.assignedUserCount }),
    },
    {
      title: t('common:field.actions'),
      render: (_, s) => (
        <Space size={4}>
          <Button
            size="small"
            onClick={() => {
              setEditing(s);
              setOpen(true);
            }}
          >
            {t('common:action.edit')}
          </Button>
          <Popconfirm
            title={t('common:message.confirmDelete')}
            onConfirm={() => remove.mutate(s.id)}
            disabled={s.isDefault || s.assignedUserCount > 0}
          >
            <Button size="small" danger disabled={s.isDefault || s.assignedUserCount > 0}>
              {t('common:action.delete')}
            </Button>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Space style={{ justifyContent: 'space-between', width: '100%' }} wrap>
        <Typography.Title level={3} style={{ margin: 0 }}>
          {t('admin:schedules.title')}
        </Typography.Title>
        <Button
          type="primary"
          onClick={() => {
            setEditing(null);
            setOpen(true);
          }}
        >
          {t('admin:schedules.create')}
        </Button>
      </Space>
      <Card>
        <Table
          rowKey="id"
          loading={q.isLoading}
          columns={columns}
          dataSource={q.data ?? []}
          pagination={false}
          scroll={{ x: 1100 }}
        />
      </Card>
      <ShiftTransitionRules schedules={q.data ?? []} />

      <Modal
        open={open}
        title={editing ? t('common:action.edit') : t('admin:schedules.create')}
        onCancel={() => setOpen(false)}
        onOk={() => form.submit()}
        confirmLoading={save.isPending}
        destroyOnHidden
      >
        <Form form={form} layout="vertical" onFinish={(v) => save.mutate(v)}>
          <Form.Item
            name="name"
            label={t('common:field.entityName')}
            rules={[{ required: true }]}
            {...err('name')}
          >
            <Input />
          </Form.Item>
          <Form.Item
            name="code"
            label={t('admin:schedules.code')}
            extra={t('admin:schedules.codeHint')}
            {...err('code')}
          >
            <Input maxLength={10} style={{ maxWidth: 160 }} />
          </Form.Item>
          <Space>
            <Form.Item
              name="startTime"
              label={t('admin:schedules.startTime')}
              rules={[{ required: true }]}
            >
              <TimePicker format="HH:mm" minuteStep={1} />
            </Form.Item>
            <Form.Item
              name="endTime"
              label={t('admin:schedules.endTime')}
              rules={[{ required: true }]}
              extra={t('admin:schedules.overnightHint')}
            >
              <TimePicker format="HH:mm" minuteStep={1} />
            </Form.Item>
          </Space>
          <Space>
            <Form.Item
              name="breakStartTime"
              label={t('admin:schedules.breakStart')}
              rules={[{ required: true }]}
              {...err('breakStartTime')}
            >
              <TimePicker format="HH:mm" minuteStep={1} />
            </Form.Item>
            <Form.Item
              name="breakEndTime"
              label={t('admin:schedules.breakEnd')}
              rules={[{ required: true }]}
              extra={t('admin:schedules.breakHint')}
              {...err('breakEndTime')}
            >
              <TimePicker format="HH:mm" minuteStep={1} />
            </Form.Item>
            <Form.Item
              name="lateGraceMinutes"
              label={t('admin:schedules.lateGrace')}
              rules={[{ required: true }]}
            >
              <InputNumber min={0} max={240} />
            </Form.Item>
            <Form.Item
              name="earlyLeaveGraceMinutes"
              label={t('admin:schedules.earlyLeaveGrace')}
              rules={[{ required: true }]}
            >
              <InputNumber min={0} max={240} />
            </Form.Item>
          </Space>
          <Form.Item
            name="workdays"
            label={t('admin:schedules.workdays')}
            rules={[{ required: true }]}
            {...err('workdays')}
          >
            <Checkbox.Group
              options={WEEKDAYS.map((d) => ({ value: d, label: t('common:weekday.' + d) }))}
            />
          </Form.Item>
          <Form.Item
            name="isDefault"
            label={t('admin:schedules.isDefault')}
            valuePropName="checked"
          >
            <Switch />
          </Form.Item>
        </Form>
      </Modal>
    </Space>
  );
}
