import { Alert, Button, Form, Input, Result } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { authApi } from '../../api/auth';
import { AuthShell } from '../../layout/AuthShell';
import { describeError } from '../../lib/errors';
import { PasswordForm, type PasswordFormValues } from './PasswordForm';

export function ForgotPasswordPage() {
  const { t } = useTranslation(['auth', 'common']);
  const [sent, setSent] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onFinish = async (values: { email: string }) => {
    setSubmitting(true);
    setError(null);
    try {
      await authApi.forgotPassword(values);
      setSent(true);
    } catch (err) {
      setError(describeError(t, err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell title={t('auth:forgot.title')}>
      {sent ? (
        <Result
          status="success"
          title={t('auth:forgot.sent')}
          extra={<Link to="/login">{t('common:action.back')}</Link>}
        />
      ) : (
        <>
          <Alert type="info" showIcon message={t('auth:forgot.hint')} />
          {error && <Alert type="error" showIcon message={error} />}
          <Form layout="vertical" onFinish={onFinish} requiredMark={false}>
            <Form.Item
              name="email"
              label={t('common:field.email')}
              rules={[{ required: true, type: 'email' }]}
            >
              <Input autoFocus />
            </Form.Item>
            <Button type="primary" htmlType="submit" block loading={submitting}>
              {t('common:action.submit')}
            </Button>
          </Form>
          <Link to="/login">{t('common:action.back')}</Link>
        </>
      )}
    </AuthShell>
  );
}

export function ResetPasswordPage() {
  const { t } = useTranslation(['auth', 'common']);
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const token = params.get('token') ?? '';
  const [error, setError] = useState<string | null>(token ? null : t('auth:reset.invalid'));
  const [submitting, setSubmitting] = useState(false);

  const onSubmit = async (values: PasswordFormValues) => {
    setSubmitting(true);
    setError(null);
    try {
      await authApi.resetPassword({ token, newPassword: values.newPassword });
      navigate('/login', { replace: true, state: { notice: t('auth:reset.success') } });
    } catch (err) {
      setError(describeError(t, err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell title={t('auth:reset.title')}>
      {error && <Alert type="error" showIcon message={error} />}
      {token && (
        <PasswordForm
          requireCurrent={false}
          onSubmit={onSubmit}
          submitting={submitting}
          submitLabel={t('common:action.submit')}
        />
      )}
      <Link to="/forgot-password">{t('auth:login.forgot')}</Link>
    </AuthShell>
  );
}
