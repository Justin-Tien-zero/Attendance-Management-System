import { ErrorCode } from '@ams/shared';
import { Alert, Button, Form, Input } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../../auth/AuthContext';
import { AuthShell } from '../../layout/AuthShell';
import { describeError, extractApiError } from '../../lib/errors';

export function LoginPage() {
  const { t } = useTranslation(['auth', 'common']);
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const onFinish = async (values: { email: string; password: string }) => {
    setSubmitting(true);
    setError(null);
    try {
      const user = await login(values.email, values.password);
      const from = (location.state as { from?: { pathname: string } } | null)?.from?.pathname;
      navigate(user.mustChangePassword ? '/force-change-password' : (from ?? '/'), {
        replace: true,
      });
    } catch (err) {
      const api = extractApiError(err);
      // 嘗試次數過多時同時顯示可重試秒數
      setError(
        api?.code === ErrorCode.TOO_MANY_LOGIN_ATTEMPTS
          ? describeError(t, err)
          : describeError(t, err),
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell title={t('auth:login.title')}>
      {error && <Alert type="error" showIcon message={error} />}
      <Form layout="vertical" onFinish={onFinish} requiredMark={false}>
        <Form.Item
          name="email"
          label={t('common:field.email')}
          rules={[{ required: true, type: 'email' }]}
        >
          <Input autoComplete="username" autoFocus />
        </Form.Item>
        <Form.Item name="password" label={t('common:field.password')} rules={[{ required: true }]}>
          <Input.Password autoComplete="current-password" />
        </Form.Item>
        <Button type="primary" htmlType="submit" block loading={submitting}>
          {t('auth:login.submit')}
        </Button>
      </Form>
      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
        <span className="wb-muted" style={{ fontSize: 'var(--t-record)' }}>
          {t('auth:login.remember')}
        </span>
        <Link to="/forgot-password">{t('auth:login.forgot')}</Link>
      </div>
    </AuthShell>
  );
}
