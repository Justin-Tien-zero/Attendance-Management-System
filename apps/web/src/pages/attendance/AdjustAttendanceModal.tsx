import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Alert, App, DatePicker, Form, Input, Modal } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useTranslation } from 'react-i18next';
import { attendanceApi } from '../../api/attendance';
import { UserSelect } from '../../components/UserSelect';
import { describeError } from '../../lib/errors';

interface Values {
  userId: string;
  workDate: Dayjs;
  clockInAt?: Dayjs | null;
  clockOutAt?: Dayjs | null;
  note?: string;
  reason: string;
}

/** 管理者補登／修正打卡。原因必填，表單層即阻擋。 */
export function AdjustAttendanceModal({
  open,
  onClose,
  initial,
}: {
  open: boolean;
  onClose: () => void;
  initial?: { userId?: string; workDate?: string };
}) {
  const { t } = useTranslation(['attendance', 'common']);
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [form] = Form.useForm<Values>();

  const adjust = useMutation({
    mutationFn: (v: Values) =>
      attendanceApi.adjust({
        userId: v.userId,
        workDate: v.workDate.format('YYYY-MM-DD'),
        clockInAt: v.clockInAt ? v.clockInAt.toISOString() : null,
        clockOutAt: v.clockOutAt ? v.clockOutAt.toISOString() : null,
        ...(v.note ? { note: v.note } : {}),
        reason: v.reason,
      }),
    onSuccess: () => {
      message.success(t('common:message.saved'));
      void qc.invalidateQueries({ queryKey: ['attendance'] });
      form.resetFields();
      onClose();
    },
    onError: (err) => message.error(describeError(t, err)),
  });

  return (
    <Modal
      open={open}
      title={t('attendance:adjust.title')}
      onCancel={onClose}
      onOk={() => form.submit()}
      confirmLoading={adjust.isPending}
      destroyOnClose
    >
      <Alert
        type="info"
        showIcon
        message={t('attendance:adjust.hint')}
        style={{ marginBottom: 16 }}
      />
      <Form
        form={form}
        layout="vertical"
        onFinish={(v) => adjust.mutate(v)}
        initialValues={{
          userId: initial?.userId,
          workDate: initial?.workDate ? dayjs(initial.workDate) : dayjs(),
        }}
      >
        <Form.Item name="userId" label={t('common:field.name')} rules={[{ required: true }]}>
          <UserSelect />
        </Form.Item>
        <Form.Item name="workDate" label={t('common:field.date')} rules={[{ required: true }]}>
          <DatePicker style={{ width: '100%' }} />
        </Form.Item>
        <Form.Item name="clockInAt" label={t('attendance:clock.clockIn')}>
          <DatePicker showTime format="YYYY-MM-DD HH:mm" style={{ width: '100%' }} />
        </Form.Item>
        <Form.Item name="clockOutAt" label={t('attendance:clock.clockOut')}>
          <DatePicker showTime format="YYYY-MM-DD HH:mm" style={{ width: '100%' }} />
        </Form.Item>
        <Form.Item name="note" label={t('common:field.comment')}>
          <Input maxLength={200} />
        </Form.Item>
        <Form.Item
          name="reason"
          label={t('common:field.reason')}
          rules={[{ required: true, message: t('attendance:adjust.reasonRequired') }]}
        >
          <Input.TextArea rows={2} maxLength={500} />
        </Form.Item>
      </Form>
    </Modal>
  );
}
