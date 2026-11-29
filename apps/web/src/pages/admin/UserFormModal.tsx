import {
  ALL_GENDERS,
  Gender,
  Locale,
  Role,
  type CreateUserInput,
  type UserDetail,
} from '@ams/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, DatePicker, Form, Input, Modal, Select } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { schedulesApi } from '../../api/admin';
import { calendarApi } from '../../api/calendar';
import { departmentsApi, flattenDepartments } from '../../api/departments';
import { shiftsApi } from '../../api/shifts';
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
  /** 調班權限：可管理的部門。另走調班權限端點儲存，不屬於使用者本身的欄位 */
  shiftEditorDepartmentIds?: string[];
}

/** 檢查基本班別變更影響的範圍：與排班表的查詢上限相同 */
const ADJUSTMENT_LOOKAHEAD_DAYS = 62;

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
  const { t } = useTranslation(['admin', 'common', 'shift']);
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
  const editorDepartments = useQuery({
    queryKey: ['shift-editor-departments', editing?.id],
    queryFn: () => shiftsApi.editorDepartments(editing!.id),
    enabled: open && !!editing,
  });
  // 今天起的調班天數：變更基本班別不會移除它們，也不會重新檢查換班銜接限制
  const today = dayjs().format('YYYY-MM-DD');
  const upcoming = useQuery({
    queryKey: ['working-days', editing?.id, today, 'upcoming'],
    queryFn: () =>
      calendarApi.workingDays(
        today,
        dayjs()
          .add(ADJUSTMENT_LOOKAHEAD_DAYS - 1, 'day')
          .format('YYYY-MM-DD'),
        editing!.id,
      ),
    enabled: open && !!editing,
  });
  const upcomingAdjustments = (upcoming.data ?? []).filter((d) => d.isAdjusted).length;
  const selectedSchedule = Form.useWatch('workScheduleId', form);
  const baseChanged =
    !!editing && !!selectedSchedule && selectedSchedule !== editing.workScheduleId;

  useEffect(() => {
    if (open && editing && editorDepartments.data) {
      form.setFieldValue('shiftEditorDepartmentIds', editorDepartments.data);
    }
  }, [open, editing, editorDepartments.data, form]);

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
      const result = editing
        ? { user: await usersApi.update(editing.id, input), emailDelivery: null }
        : await usersApi.create(input);
      // 編輯時欄位尚未載入就送出會被當成「移除全部授權」，因此只在值確實存在時寫入
      if (v.shiftEditorDepartmentIds !== undefined) {
        await shiftsApi.setEditorDepartments(result.user.id, v.shiftEditorDepartmentIds);
      }
      return result;
    },
    onSuccess: (res) => {
      if (res.emailDelivery) {
        // 不宣稱寄送成功：此刻郵件才剛排入背景寄送。說成功而其實失敗，
        // 會讓管理者以為對方已收到一次性密碼而不去追查
        notification.info({
          message: t('admin:users.createdHint'),
          description: t('admin:users.emailQueued'),
        });
      } else {
        message.success(t('common:message.saved'));
      }
      void qc.invalidateQueries({ queryKey: ['users'] });
      void qc.invalidateQueries({ queryKey: ['shift-editor-departments'] });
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
        {baseChanged && upcomingAdjustments > 0 && (
          <Alert
            type="info"
            style={{ marginBlockEnd: 16 }}
            message={t('shift:editor.baseChangeWarning', { count: upcomingAdjustments })}
          />
        )}
        <Form.Item
          name="shiftEditorDepartmentIds"
          label={t('shift:editor.label')}
          extra={t('shift:editor.hint')}
        >
          <Select
            mode="multiple"
            allowClear
            optionFilterProp="label"
            loading={departments.isLoading || editorDepartments.isLoading}
            options={flattenDepartments(departments.data ?? [])}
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
