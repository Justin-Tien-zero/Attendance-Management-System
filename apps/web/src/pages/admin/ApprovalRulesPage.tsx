import { RequestType, type ApprovalFlowRuleDetail, type ApprovalFlowRuleInput } from '@ams/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App,
  Button,
  Card,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { approvalRulesApi } from '../../api/admin';
import { departmentsApi, flattenDepartments } from '../../api/departments';
import { leavesApi } from '../../api/leaves';
import { describeError, fieldErrorMap } from '../../lib/errors';
import { fmtMinutes, leaveTypeLabel } from '../../lib/format';

type Values = ApprovalFlowRuleInput;

/** 簽核規則管理：依單據類型、假別、部門與時數區間決定關卡數；預設規則不可刪除。 */
export function ApprovalRulesPage() {
  const { t } = useTranslation(['approval', 'admin', 'leave', 'common']);
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [form] = Form.useForm<Values>();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<ApprovalFlowRuleDetail | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const requestType = Form.useWatch('requestType', form);

  const q = useQuery({ queryKey: ['approval-rules'], queryFn: approvalRulesApi.list });
  const types = useQuery({ queryKey: ['leave-types'], queryFn: leavesApi.types, enabled: open });
  const departments = useQuery({
    queryKey: ['departments', 'tree', false],
    queryFn: () => departmentsApi.tree(false),
    enabled: open,
  });
  const invalidate = () => void qc.invalidateQueries({ queryKey: ['approval-rules'] });

  useEffect(() => {
    if (!open) return;
    setFieldErrors({});
    if (editing) form.setFieldsValue(editing);
    else {
      form.resetFields();
      form.setFieldsValue({ requestType: RequestType.LEAVE, requiredSteps: 1 });
    }
  }, [open, editing, form]);

  const save = useMutation({
    mutationFn: async (v: Values) => {
      const input: Values = {
        ...v,
        leaveTypeId: v.requestType === RequestType.LEAVE ? (v.leaveTypeId ?? null) : null,
        departmentId: v.departmentId ?? null,
        minMinutes: v.minMinutes ?? null,
        maxMinutes: v.maxMinutes ?? null,
      };
      if (editing) await approvalRulesApi.update(editing.id, input);
      else await approvalRulesApi.create(input);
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
    mutationFn: (id: string) => approvalRulesApi.remove(id),
    onSuccess: () => {
      message.success(t('common:message.deleted'));
      invalidate();
    },
    onError: (err) => message.error(describeError(t, err)),
  });

  const err = (name: string) =>
    fieldErrors[name] ? { validateStatus: 'error' as const, help: fieldErrors[name] } : {};
  const range = (r: ApprovalFlowRuleDetail) =>
    r.minMinutes == null && r.maxMinutes == null
      ? t('approval:rules.unbounded')
      : `${r.minMinutes != null ? fmtMinutes(t, r.minMinutes) : '0'} ~ ${r.maxMinutes != null ? fmtMinutes(t, r.maxMinutes) : '∞'}`;

  const columns: ColumnsType<ApprovalFlowRuleDetail> = [
    {
      title: t('common:field.entityName'),
      render: (_, r) => (
        <Space size={4}>
          {r.name}
          {r.isDefault && <Tag color="blue">{t('approval:rules.isDefault')}</Tag>}
        </Space>
      ),
    },
    {
      title: t('common:field.type'),
      dataIndex: 'requestType',
      render: (v: RequestType) => t('approval:requestType.' + v),
    },
    {
      title: t('approval:rules.scope'),
      render: (_, r) => (
        <Space size={4} wrap>
          <Tag>
            {r.leaveTypeCode
              ? leaveTypeLabel(t, r.leaveTypeCode)
              : t('approval:rules.anyLeaveType')}
          </Tag>
          <Tag>{r.departmentName ?? t('approval:rules.anyDepartment')}</Tag>
        </Space>
      ),
    },
    { title: t('approval:rules.range'), render: (_, r) => range(r) },
    { title: t('approval:rules.requiredSteps'), dataIndex: 'requiredSteps' },
    {
      title: t('common:field.actions'),
      render: (_, r) => (
        <Space size={4}>
          <Button
            size="small"
            onClick={() => {
              setEditing(r);
              setOpen(true);
            }}
          >
            {t('common:action.edit')}
          </Button>
          <Popconfirm
            title={t('common:message.confirmDelete')}
            onConfirm={() => remove.mutate(r.id)}
            disabled={r.isDefault}
          >
            <Button size="small" danger disabled={r.isDefault}>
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
          {t('approval:rules.title')}
        </Typography.Title>
        <Button
          type="primary"
          onClick={() => {
            setEditing(null);
            setOpen(true);
          }}
        >
          {t('common:action.create')}
        </Button>
      </Space>
      <Card>
        <Alert
          type="info"
          showIcon
          message={t('approval:rules.defaultHint')}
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
        title={editing ? t('common:action.edit') : t('common:action.create')}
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
          <Form.Item name="requestType" label={t('common:field.type')} rules={[{ required: true }]}>
            <Select
              disabled={editing?.isDefault}
              options={Object.values(RequestType).map((v) => ({
                value: v,
                label: t('approval:requestType.' + v),
              }))}
            />
          </Form.Item>
          {requestType === RequestType.LEAVE && (
            <Form.Item
              name="leaveTypeId"
              label={t('common:field.leaveType')}
              {...err('leaveTypeId')}
            >
              <Select
                allowClear
                disabled={editing?.isDefault}
                placeholder={t('approval:rules.anyLeaveType')}
                options={(types.data ?? [])
                  .filter((lt) => lt.isActive)
                  .map((lt) => ({
                    value: lt.id,
                    label: leaveTypeLabel(t, lt.code, lt.customName),
                  }))}
              />
            </Form.Item>
          )}
          <Form.Item
            name="departmentId"
            label={t('common:field.department')}
            {...err('departmentId')}
          >
            <Select
              allowClear
              showSearch
              optionFilterProp="label"
              disabled={editing?.isDefault}
              placeholder={t('approval:rules.anyDepartment')}
              options={flattenDepartments(departments.data ?? [])}
            />
          </Form.Item>
          <Space>
            <Form.Item name="minMinutes" label={t('common:field.from')} {...err('minMinutes')}>
              <InputNumber min={0} disabled={editing?.isDefault} placeholder="0" />
            </Form.Item>
            <Form.Item name="maxMinutes" label={t('common:field.to')} {...err('maxMinutes')}>
              <InputNumber min={0} disabled={editing?.isDefault} placeholder="∞" />
            </Form.Item>
          </Space>
          <Form.Item
            name="requiredSteps"
            label={t('approval:rules.requiredSteps')}
            rules={[{ required: true }]}
            {...err('requiredSteps')}
          >
            <InputNumber min={1} max={5} />
          </Form.Item>
        </Form>
      </Modal>
    </Space>
  );
}
