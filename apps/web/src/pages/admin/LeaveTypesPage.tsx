import {
  ALL_LEAVE_UNITS,
  MINIMUM_UNIT_MINUTES_CHOICES,
  type CreateLeaveTypeInput,
  type LeaveTypeDetail,
} from '@ams/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App,
  Button,
  Card,
  Checkbox,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { leaveTypesApi } from '../../api/admin';
import { describeError, fieldErrorMap } from '../../lib/errors';
import { leaveTypeLabel } from '../../lib/format';

interface Values extends CreateLeaveTypeInput {
  isActive?: boolean;
}

/** 假別管理。代碼建立後唯讀；已被使用的假別無法刪除，只能停用（由伺服端回傳錯誤代碼）。 */
export function LeaveTypesPage() {
  const { t } = useTranslation(['admin', 'leave', 'common']);
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [form] = Form.useForm<Values>();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<LeaveTypeDetail | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const q = useQuery({ queryKey: ['leave-types', 'all'], queryFn: leaveTypesApi.list });
  const invalidate = () => void qc.invalidateQueries({ queryKey: ['leave-types'] });

  useEffect(() => {
    if (!open) return;
    setFieldErrors({});
    if (editing) form.setFieldsValue({ ...editing, customName: editing.customName ?? undefined });
    else {
      form.resetFields();
      form.setFieldsValue({
        deductsBalance: true,
        requiresAttachment: false,
        minimumUnitMinutes: 60,
        minimumLeaveMinutes: 60,
        allowedUnits: [...ALL_LEAVE_UNITS],
        requiredDaysInAdvance: 0,
        isActive: true,
      });
    }
  }, [open, editing, form]);

  const save = useMutation({
    mutationFn: async (v: Values) => {
      const { code, isActive, ...rest } = v;
      if (editing)
        await leaveTypesApi.update(editing.id, {
          ...rest,
          isActive,
          customName: rest.customName || undefined,
        });
      else await leaveTypesApi.create({ code, ...rest, customName: rest.customName || undefined });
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
    mutationFn: (id: string) => leaveTypesApi.remove(id),
    onSuccess: () => {
      message.success(t('common:message.deleted'));
      invalidate();
    },
    onError: (err) => message.error(describeError(t, err)),
  });

  const err = (name: string) =>
    fieldErrors[name] ? { validateStatus: 'error' as const, help: fieldErrors[name] } : {};
  const yesNo = (v: boolean) =>
    v ? <Tag color="green">{t('common:yes')}</Tag> : <Tag>{t('common:no')}</Tag>;

  const columns: ColumnsType<LeaveTypeDetail> = [
    {
      title: t('admin:leaveTypes.code'),
      dataIndex: 'code',
      render: (v: string, lt) => (
        <Space size={4}>
          <code>{v}</code>
          {lt.isSystem && <Tag color="blue">{t('admin:leaveTypes.system')}</Tag>}
        </Space>
      ),
    },
    {
      title: t('common:field.entityName'),
      render: (_, lt) => leaveTypeLabel(t, lt.code, lt.customName),
    },
    { title: t('admin:leaveTypes.deductsBalance'), dataIndex: 'deductsBalance', render: yesNo },
    {
      title: t('admin:leaveTypes.requiresAttachment'),
      dataIndex: 'requiresAttachment',
      render: yesNo,
    },
    { title: t('admin:leaveTypes.minimumUnit'), dataIndex: 'minimumUnitMinutes' },
    { title: t('admin:leaveTypes.minimumLeave'), dataIndex: 'minimumLeaveMinutes' },
    {
      title: t('admin:leaveTypes.allowedUnits'),
      render: (_, lt) => (
        <Space size={4} wrap>
          {lt.allowedUnits.map((u) => (
            <Tag key={u}>{t('leave:unit.' + u)}</Tag>
          ))}
        </Space>
      ),
    },
    { title: t('admin:leaveTypes.advanceDays'), dataIndex: 'requiredDaysInAdvance' },
    {
      title: t('common:field.status'),
      dataIndex: 'isActive',
      render: (v: boolean) => (
        <Tag color={v ? 'green' : 'default'}>
          {v ? t('common:status.enabled') : t('common:status.disabled')}
        </Tag>
      ),
    },
    {
      title: t('common:field.actions'),
      render: (_, lt) => (
        <Space size={4}>
          <Button
            size="small"
            onClick={() => {
              setEditing(lt);
              setOpen(true);
            }}
          >
            {t('common:action.edit')}
          </Button>
          <Popconfirm
            title={t('common:message.confirmDelete')}
            onConfirm={() => remove.mutate(lt.id)}
            disabled={lt.isSystem}
          >
            <Button size="small" danger disabled={lt.isSystem}>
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
          {t('admin:leaveTypes.title')}
        </Typography.Title>
        <Button
          type="primary"
          onClick={() => {
            setEditing(null);
            setOpen(true);
          }}
        >
          {t('admin:leaveTypes.create')}
        </Button>
      </Space>
      <Card>
        <Alert
          type="info"
          showIcon
          message={t('admin:leaveTypes.inUseHint')}
          style={{ marginBottom: 16 }}
        />
        <Table
          rowKey="id"
          loading={q.isLoading}
          columns={columns}
          dataSource={q.data ?? []}
          pagination={false}
          scroll={{ x: 900 }}
        />
      </Card>

      <Modal
        open={open}
        title={editing ? t('common:action.edit') : t('admin:leaveTypes.create')}
        onCancel={() => setOpen(false)}
        onOk={() => form.submit()}
        confirmLoading={save.isPending}
        destroyOnHidden
      >
        <Form form={form} layout="vertical" onFinish={(v) => save.mutate(v)}>
          <Form.Item
            name="code"
            label={t('admin:leaveTypes.code')}
            rules={[{ required: true, pattern: /^[a-z][a-z0-9_]{1,49}$/ }]}
            extra={t('admin:leaveTypes.codeHint')}
            {...err('code')}
          >
            <Input disabled={!!editing} />
          </Form.Item>
          <Form.Item
            name="customName"
            label={t('admin:leaveTypes.customName')}
            {...err('customName')}
          >
            <Input disabled={editing?.isSystem} />
          </Form.Item>
          <Space>
            <Form.Item
              name="deductsBalance"
              label={t('admin:leaveTypes.deductsBalance')}
              valuePropName="checked"
            >
              <Switch />
            </Form.Item>
            <Form.Item
              name="requiresAttachment"
              label={t('admin:leaveTypes.requiresAttachment')}
              valuePropName="checked"
            >
              <Switch />
            </Form.Item>
            {editing && (
              <Form.Item name="isActive" label={t('common:field.status')} valuePropName="checked">
                <Switch />
              </Form.Item>
            )}
          </Space>
          <Form.Item
            name="allowedUnits"
            label={t('admin:leaveTypes.allowedUnits')}
            rules={[{ required: true }]}
            extra={t('admin:leaveTypes.allowedUnitsHint')}
            {...err('allowedUnits')}
          >
            <Checkbox.Group
              options={ALL_LEAVE_UNITS.map((u) => ({ value: u, label: t('leave:unit.' + u) }))}
            />
          </Form.Item>
          <Space>
            <Form.Item
              name="minimumUnitMinutes"
              label={t('admin:leaveTypes.minimumUnit')}
              rules={[{ required: true }]}
              extra={t('admin:leaveTypes.minimumUnitHint')}
              {...err('minimumUnitMinutes')}
            >
              <Select
                style={{ width: 120 }}
                options={MINIMUM_UNIT_MINUTES_CHOICES.map((m) => ({ value: m, label: String(m) }))}
              />
            </Form.Item>
            <Form.Item
              name="minimumLeaveMinutes"
              label={t('admin:leaveTypes.minimumLeave')}
              rules={[{ required: true }]}
              extra={t('admin:leaveTypes.minimumLeaveHint')}
              {...err('minimumLeaveMinutes')}
            >
              <InputNumber min={1} max={1440} />
            </Form.Item>
            <Form.Item
              name="requiredDaysInAdvance"
              label={t('admin:leaveTypes.advanceDays')}
              rules={[{ required: true }]}
            >
              <InputNumber min={0} max={365} />
            </Form.Item>
          </Space>
        </Form>
      </Modal>
    </Space>
  );
}
