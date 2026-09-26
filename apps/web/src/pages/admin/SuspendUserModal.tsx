import { UserStatus, type UserDetail } from '@ams/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, DatePicker, Form, Input, List, Modal, Select, Space, Typography } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { usersApi } from '../../api/users';
import { UserSelect } from '../../components/UserSelect';
import { describeError } from '../../lib/errors';

interface Values {
  status: UserStatus;
  /** 僅離職狀態需要，且不得早於到職日 */
  terminationDate?: Dayjs;
  subordinateTransferToId?: string;
  approvalTransferToId?: string;
  reason?: string;
}

/** 變更使用者狀態。停用／離職時先查牽連項目，有下屬或待簽件時強制指定接手者。 */
export function SuspendUserModal({
  open,
  onClose,
  user,
}: {
  open: boolean;
  onClose: () => void;
  user: UserDetail | null;
}) {
  const { t } = useTranslation(['admin', 'common', 'approval']);
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [form] = Form.useForm<Values>();
  const status = Form.useWatch('status', form);
  const leaving = status === UserStatus.SUSPENDED || status === UserStatus.RESIGNED;

  const blockers = useQuery({
    queryKey: ['users', user?.id, 'suspension-blockers'],
    queryFn: () => usersApi.suspensionBlockers(user!.id),
    enabled: open && !!user && user.status === UserStatus.ACTIVE,
  });

  useEffect(() => {
    if (open && user) {
      form.resetFields();
      form.setFieldsValue({
        status: user.status === UserStatus.ACTIVE ? UserStatus.SUSPENDED : UserStatus.ACTIVE,
      });
    }
  }, [open, user, form]);

  const save = useMutation({
    mutationFn: (v: Values) =>
      usersApi.changeStatus(user!.id, {
        ...v,
        terminationDate: v.terminationDate?.format('YYYY-MM-DD'),
      }),
    onSuccess: () => {
      message.success(t('common:message.saved'));
      void qc.invalidateQueries({ queryKey: ['users'] });
      void qc.invalidateQueries({ queryKey: ['approvals'] });
      onClose();
    },
    onError: (err) => message.error(describeError(t, err)),
  });

  const hasSubs = (blockers.data?.subordinates.length ?? 0) > 0;
  const hasApprovals = (blockers.data?.pendingApprovals.length ?? 0) > 0;

  return (
    <Modal
      open={open}
      title={t('admin:users.changeStatus')}
      onCancel={onClose}
      onOk={() => form.submit()}
      confirmLoading={save.isPending}
      okButtonProps={{ danger: leaving, disabled: leaving && blockers.isLoading }}
      destroyOnHidden
    >
      <Form form={form} layout="vertical" onFinish={(v) => save.mutate(v)}>
        <Typography.Paragraph>
          {user?.name} ({user?.employeeNo})
        </Typography.Paragraph>
        <Form.Item name="status" label={t('common:field.status')} rules={[{ required: true }]}>
          <Select
            options={Object.values(UserStatus).map((s) => ({
              value: s,
              label: t('common:status.' + s),
            }))}
          />
        </Form.Item>

        {leaving && (hasSubs || hasApprovals) && (
          <Space direction="vertical" style={{ width: '100%' }} size="middle">
            <Alert type="warning" showIcon message={t('admin:users.blockersHint')} />
            {hasSubs && (
              <>
                <List
                  size="small"
                  header={t('admin:users.subordinates')}
                  dataSource={blockers.data!.subordinates}
                  renderItem={(s) => (
                    <List.Item>
                      {s.name} ({s.employeeNo})
                    </List.Item>
                  )}
                />
                <Form.Item
                  name="subordinateTransferToId"
                  label={t('admin:users.transferSubordinates')}
                  rules={[{ required: true }]}
                >
                  <UserSelect excludeIds={user ? [user.id] : []} />
                </Form.Item>
              </>
            )}
            {hasApprovals && (
              <>
                <List
                  size="small"
                  header={t('admin:users.pendingApprovals')}
                  dataSource={blockers.data!.pendingApprovals}
                  renderItem={(p) => (
                    <List.Item>
                      {t('approval:requestType.' + p.requestType)} · {p.requestId.slice(0, 8)}
                    </List.Item>
                  )}
                />
                <Form.Item
                  name="approvalTransferToId"
                  label={t('admin:users.transferApprovals')}
                  rules={[{ required: true }]}
                >
                  <UserSelect excludeIds={user ? [user.id] : []} />
                </Form.Item>
              </>
            )}
          </Space>
        )}

        {status === UserStatus.RESIGNED && (
          <Form.Item
            name="terminationDate"
            label={t('common:field.terminationDate')}
            rules={[{ required: true }]}
          >
            <DatePicker
              style={{ width: '100%' }}
              format="YYYY-MM-DD"
              // 離職日不得早於到職日；可為未來以便預先登記
              disabledDate={(d) => (user ? d.isBefore(dayjs(user.hireDate), 'day') : false)}
            />
          </Form.Item>
        )}
        <Form.Item name="reason" label={t('common:field.reason')}>
          <Input.TextArea rows={2} />
        </Form.Item>
      </Form>
    </Modal>
  );
}
