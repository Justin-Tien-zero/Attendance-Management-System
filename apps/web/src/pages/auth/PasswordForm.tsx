import { createPasswordSchema } from '@ams/shared';
import { Button, Form, Input } from 'antd';
import { useTranslation } from 'react-i18next';

const MIN_LENGTH = 8;

export interface PasswordFormValues {
  currentPassword?: string;
  newPassword: string;
  confirm: string;
}

/**
 * 變更／重設密碼共用的表單。強度規則直接使用共用套件的 schema，
 * 與伺服端完全一致。
 */
export function PasswordForm({
  requireCurrent,
  onSubmit,
  submitting,
  submitLabel,
}: {
  requireCurrent: boolean;
  onSubmit: (values: PasswordFormValues) => void;
  submitting: boolean;
  submitLabel: string;
}) {
  const { t } = useTranslation(['auth', 'common']);
  const schema = createPasswordSchema(MIN_LENGTH);

  return (
    <Form<PasswordFormValues> layout="vertical" onFinish={onSubmit} requiredMark={false}>
      {requireCurrent && (
        <Form.Item
          name="currentPassword"
          label={t('auth:changePassword.current')}
          rules={[{ required: true }]}
        >
          <Input.Password autoComplete="current-password" />
        </Form.Item>
      )}
      <Form.Item
        name="newPassword"
        label={t('auth:changePassword.new')}
        extra={t('auth:changePassword.rules', { min: MIN_LENGTH })}
        rules={[
          { required: true },
          {
            validator: (_, value: string) =>
              !value || schema.safeParse(value).success
                ? Promise.resolve()
                : Promise.reject(new Error(t('auth:changePassword.rules', { min: MIN_LENGTH }))),
          },
        ]}
      >
        <Input.Password autoComplete="new-password" />
      </Form.Item>
      <Form.Item
        name="confirm"
        label={t('auth:changePassword.confirm')}
        dependencies={['newPassword']}
        rules={[
          { required: true },
          ({ getFieldValue }) => ({
            validator: (_, value: string) =>
              value === getFieldValue('newPassword')
                ? Promise.resolve()
                : Promise.reject(new Error(t('auth:changePassword.mismatch'))),
          }),
        ]}
      >
        <Input.Password autoComplete="new-password" />
      </Form.Item>
      <Button type="primary" htmlType="submit" block loading={submitting}>
        {submitLabel}
      </Button>
    </Form>
  );
}
