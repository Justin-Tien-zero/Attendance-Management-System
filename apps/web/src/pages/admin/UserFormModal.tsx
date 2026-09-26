import {
  ALL_GENDERS,
  Gender,
  Locale,
  Role,
  type CreateUserInput,
  type UserDetail,
} from '@ams/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { App, DatePicker, Form, Input, Modal, Select } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { schedulesApi } from '../../api/admin';
import { departmentsApi, flattenDepartments } from '../../api/departments';
import { usersApi } from '../../api/users';
import { UserSelect } from '../../components/UserSelect';
import { describeError, fieldErrorMap } from '../../lib/errors';

interface Values {
  email: string;
  name: string;
  employeeNo: string;
  departmentId?: string | null;
  managerId?: string | null;
  workScheduleId?: string;
  hireDate: Dayjs;
  role: Role;
  locale?: Locale;
  gender: Gender;
}

/** 新增／編輯使用者。新增成功後依寄信結果顯示不同提示。 */
export function UserFormModal({
  open,
  onClose,
  editing,
}: {
  open: boolean;
  onClose: () => void;
  editing: UserDetail | null;
}) {
  const { t } = useTranslation(['admin', 'common']);
  const { message, notification } = App.useApp();
  const qc = useQueryClient();
  const [form] = Form.useForm<Values>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const departments = useQuery({
    queryKey: ['departments', 'tree', false],
    queryFn: () => departmentsApi.tree(false),
    enabled: open,
  });
  const schedules = useQuery({
    queryKey: ['schedules'],
    queryFn: schedulesApi.list,
    enabled: open,
  });

  useEffect(() => {
    if (!open) return;
    setFieldErrors({});
    if (editing) {
      form.setFieldsValue({
        email: editing.email,
        name: editing.name,
        employeeNo: editing.employeeNo,
        departmentId: editing.departmentId,
        managerId: editing.managerId,
        workScheduleId: editing.workScheduleId,
        hireDate: dayjs(editing.hireDate),
        role: editing.role,
        locale: editing.locale as Locale,
        gender: editing.gender,
      });
    } else {
      form.resetFields();
      form.setFieldsValue({ role: Role.EMPLOYEE, hireDate: dayjs(), gender: Gender.UNDISCLOSED });
    }
  }, [open, editing, form]);

  const save = useMutation({
    mutationFn: async (v: Values) => {
      const input: CreateUserInput = {
        email: v.email,
        name: v.name,
        employeeNo: v.employeeNo,
        departmentId: v.departmentId ?? null,
        managerId: v.managerId ?? null,
        workScheduleId: v.workScheduleId,
        hireDate: v.hireDate.format('YYYY-MM-DD'),
        role: v.role,
        locale: v.locale,
        gender: v.gender,
      };
      if (editing) return { user: await usersApi.update(editing.id, input), emailDelivery: null };
      return usersApi.create(input);
    },
    onSuccess: (res) => {
      if (res.emailDelivery) {
        if (res.emailDelivery.status === 'sent')
          notification.success({ message: t('admin:users.createdHint') });
        else
          notification.warning({
            message: t('admin:users.emailFailed'),
            description: res.emailDelivery.errorMessage ?? undefined,
          });
      } else {
        message.success(t('common:message.saved'));
      }
      void qc.invalidateQueries({ queryKey: ['users'] });
      onClose();
    },
    onError: (err) => {
      setFieldErrors(fieldErrorMap(t, err));
      message.error(describeError(t, err));
    },
  });

  const err = (name: string) =>
    fieldErrors[name] ? { validateStatus: 'error' as const, help: fieldErrors[name] } : {};

  return (
    <Modal
      open={open}
      title={editing ? t('admin:users.edit') : t('admin:users.create')}
      onCancel={onClose}
      onOk={() => form.submit()}
      confirmLoading={save.isPending}
      destroyOnHidden
      width={640}
    >
      <Form form={form} layout="vertical" onFinish={(v) => save.mutate(v)}>
        <Form.Item
          name="email"
          label={t('common:field.email')}
          rules={[{ required: true, type: 'email' }]}
          {...err('email')}
        >
          <Input />
        </Form.Item>
        <Form.Item
          name="name"
          label={t('common:field.name')}
          rules={[{ required: true }]}
          {...err('name')}
        >
          <Input />
        </Form.Item>
        <Form.Item
          name="employeeNo"
          label={t('common:field.employeeNo')}
          rules={[{ required: true }]}
          {...err('employeeNo')}
        >
          <Input />
        </Form.Item>
        <Form.Item
          name="departmentId"
          label={t('common:field.department')}
          {...err('departmentId')}
        >
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            loading={departments.isLoading}
            options={flattenDepartments(departments.data ?? [])}
          />
        </Form.Item>
        <Form.Item name="managerId" label={t('common:field.manager')} {...err('managerId')}>
          <UserSelect excludeIds={editing ? [editing.id] : []} />
        </Form.Item>
        <Form.Item
          name="workScheduleId"
          label={t('common:field.workSchedule')}
          {...err('workScheduleId')}
        >
          <Select
            allowClear
            loading={schedules.isLoading}
            options={(schedules.data ?? []).map((s) => ({ value: s.id, label: s.name }))}
          />
        </Form.Item>
        <Form.Item
          name="hireDate"
          label={t('common:field.hireDate')}
          rules={[{ required: true }]}
          {...err('hireDate')}
        >
          <DatePicker style={{ width: '100%' }} />
        </Form.Item>
        <Form.Item name="role" label={t('common:field.role')} rules={[{ required: true }]}>
          <Select
            options={Object.values(Role).map((r) => ({ value: r, label: t('common:role.' + r) }))}
          />
        </Form.Item>
        <Form.Item name="gender" label={t('common:field.gender')} {...err('gender')}>
          <Select
            options={ALL_GENDERS.map((g) => ({ value: g, label: t('common:gender.' + g) }))}
          />
        </Form.Item>
        <Form.Item name="locale" label={t('common:field.locale')}>
          <Select
            allowClear
            options={Object.values(Locale).map((l) => ({
              value: l,
              label: t('common:locale.' + l),
            }))}
          />
        </Form.Item>
      </Form>
    </Modal>
  );
}
