import { Alert, App } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { authApi } from '../../api/auth';
import { useAuth } from '../../auth/AuthContext';
import { AuthShell } from '../../layout/AuthShell';
import { describeError } from '../../lib/errors';
import { PasswordForm, type PasswordFormValues } from './PasswordForm';

/** 首次登入強制改密碼。路由守衛會把此狀態的所有其他頁面導到這裡。 */
export function ForceChangePasswordPage() {
  const { t } = useTranslation(['auth', 'common']);
  const { setUser } = useAuth();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const onSubmit = async (values: PasswordFormValues) => {
    setSubmitting(true);
    setError(null);
    try {
      const user = await authApi.changePassword({
        currentPassword: values.currentPassword ?? '',
        newPassword: values.newPassword,
      });
      setUser(user);
      message.success(t('auth:changePassword.success'));
      navigate('/', { replace: true });
    } catch (err) {
      setError(describeError(t, err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell title={t('auth:changePassword.forcedTitle')}>
      <Alert type="info" showIcon message={t('auth:changePassword.forcedHint')} />
      {error && <Alert type="error" showIcon message={error} />}
      <PasswordForm
        requireCurrent
        onSubmit={onSubmit}
        submitting={submitting}
        submitLabel={t('common:action.submit')}
      />
    </AuthShell>
  );
}
