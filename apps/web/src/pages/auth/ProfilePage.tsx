import { SUPPORTED_LOCALES, type Locale } from '@ams/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { App, Button, Card, Descriptions, Form, Input, Select, Space, Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import { authApi } from '../../api/auth';
import { usersApi } from '../../api/users';
import { useAuth } from '../../auth/AuthContext';
import { describeError } from '../../lib/errors';
import { PasswordForm, type PasswordFormValues } from './PasswordForm';

export function ProfilePage() {
  const { t } = useTranslation(['auth', 'common']);
  const { message } = App.useApp();
  const { user, setUser, setLocale } = useAuth();
  const profile = useQuery({ queryKey: ['users', 'me'], queryFn: usersApi.me });

  const saveProfile = useMutation({
    mutationFn: (values: { name: string; locale: Locale }) => usersApi.updateMe(values),
    onSuccess: async (updated, values) => {
      message.success(t('common:message.saved'));
      if (user) setUser({ ...user, name: updated.name, locale: updated.locale as Locale });
      if (values.locale !== user?.locale) await setLocale(values.locale);
      void profile.refetch();
    },
    onError: (err) => message.error(describeError(t, err)),
  });

  const changePassword = useMutation({
    mutationFn: (values: PasswordFormValues) =>
      authApi.changePassword({
        currentPassword: values.currentPassword ?? '',
        newPassword: values.newPassword,
      }),
    onSuccess: () => message.success(t('auth:changePassword.success')),
    onError: (err) => message.error(describeError(t, err)),
  });

  const p = profile.data;

  return (
    <Space direction="vertical" size="large" style={{ width: '100%', maxWidth: 720 }}>
      <Typography.Title level={3}>{t('auth:profile.title')}</Typography.Title>

      <Card title={t('auth:profile.basic')} loading={profile.isLoading}>
        {p && (
          <>
            <Descriptions column={2} size="small" style={{ marginBottom: 16 }}>
              <Descriptions.Item label={t('common:field.email')}>{p.email}</Descriptions.Item>
              <Descriptions.Item label={t('common:field.employeeNo')}>
                {p.employeeNo}
              </Descriptions.Item>
              <Descriptions.Item label={t('common:field.department')}>
                {p.departmentName ?? '-'}
              </Descriptions.Item>
              <Descriptions.Item label={t('common:field.manager')}>
                {p.managerName ?? '-'}
              </Descriptions.Item>
              <Descriptions.Item label={t('common:field.workSchedule')}>
                {p.workScheduleName}
              </Descriptions.Item>
              <Descriptions.Item label={t('common:field.hireDate')}>{p.hireDate}</Descriptions.Item>
            </Descriptions>
            <Form
              layout="vertical"
              initialValues={{ name: p.name, locale: p.locale }}
              onFinish={(v) => saveProfile.mutate(v)}
            >
              <Form.Item name="name" label={t('common:field.name')} rules={[{ required: true }]}>
                <Input />
              </Form.Item>
              <Form.Item name="locale" label={t('auth:profile.language')}>
                <Select
                  options={SUPPORTED_LOCALES.map((l) => ({
                    value: l,
                    label: t('common:locale.' + l),
                  }))}
                />
              </Form.Item>
              <Button type="primary" htmlType="submit" loading={saveProfile.isPending}>
                {t('common:action.save')}
              </Button>
            </Form>
          </>
        )}
      </Card>

      <Card title={t('auth:profile.security')}>
        <PasswordForm
          requireCurrent
          onSubmit={(v) => changePassword.mutate(v)}
          submitting={changePassword.isPending}
          submitLabel={t('auth:changePassword.title')}
        />
      </Card>
    </Space>
  );
}
