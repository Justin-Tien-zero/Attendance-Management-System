import {
  AnnualLeaveExpiryMode,
  MissingPunchTimeSource,
  type SystemSettingsInput,
} from '@ams/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App,
  Button,
  Card,
  Descriptions,
  Form,
  InputNumber,
  Select,
  Space,
  Switch,
  Typography,
} from 'antd';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { mailSettingsApi, settingsApi } from '../../api/settings';
import { describeError, fieldErrorMap } from '../../lib/errors';
import { fmtDateTime } from '../../lib/format';

/** 系統設定：政策值存於資料庫、修改後立即生效；寄信連線由環境變數決定，僅供檢視。 */
export function SettingsPage() {
  const { t } = useTranslation(['admin', 'attendance', 'common']);
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [form] = Form.useForm<SystemSettingsInput>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const deputyRequired = Form.useWatch('deputyRequired', form);

  const q = useQuery({ queryKey: ['settings'], queryFn: settingsApi.get });
  const mail = useQuery({ queryKey: ['settings', 'mail'], queryFn: mailSettingsApi.get });

  useEffect(() => {
    if (q.data) form.setFieldsValue(q.data);
  }, [q.data, form]);

  const save = useMutation({
    mutationFn: (v: SystemSettingsInput) => settingsApi.update(v),
    onSuccess: () => {
      message.success(t('common:message.saved'));
      setFieldErrors({});
      void qc.invalidateQueries({ queryKey: ['settings'] });
    },
    onError: (err) => {
      setFieldErrors(fieldErrorMap(t, err));
      message.error(describeError(t, err));
    },
  });
  const err = (name: string) =>
    fieldErrors[name] ? { validateStatus: 'error' as const, help: fieldErrors[name] } : {};

  return (
    <Space direction="vertical" size="large" style={{ width: '100%', maxWidth: 800 }}>
      <Typography.Title level={3} style={{ margin: 0 }}>
        {t('admin:settings.title')}
      </Typography.Title>

      <Card loading={q.isLoading}>
        <Form form={form} layout="vertical" onFinish={(v) => save.mutate(v)}>
          <Form.Item
            name="annualLeaveExpiryMode"
            label={t('admin:settings.annualLeaveExpiryMode')}
            rules={[{ required: true }]}
            {...err('annualLeaveExpiryMode')}
          >
            <Select
              options={Object.values(AnnualLeaveExpiryMode).map((m) => ({
                value: m,
                label: t('admin:settings.' + m),
              }))}
            />
          </Form.Item>
          <Form.Item
            name="compOffValidMonths"
            label={t('admin:settings.compOffValidMonths')}
            rules={[{ required: true }]}
            {...err('compOffValidMonths')}
          >
            <InputNumber min={1} max={36} />
          </Form.Item>
          <Space size="large" wrap>
            <Form.Item
              name="overtimeDailyLimitMinutes"
              label={t('admin:settings.overtimeDailyLimit')}
              rules={[{ required: true }]}
              {...err('overtimeDailyLimitMinutes')}
            >
              <InputNumber min={0} max={1440} step={30} />
            </Form.Item>
            <Form.Item
              name="overtimeMonthlyLimitMinutes"
              label={t('admin:settings.overtimeMonthlyLimit')}
              rules={[{ required: true }]}
              {...err('overtimeMonthlyLimitMinutes')}
            >
              <InputNumber min={0} max={44640} step={60} />
            </Form.Item>
            <Form.Item
              name="overtimeMaxFutureDays"
              label={t('admin:settings.overtimeMaxFutureDays')}
              rules={[{ required: true }]}
              {...err('overtimeMaxFutureDays')}
            >
              <InputNumber min={0} max={365} />
            </Form.Item>
          </Space>
          <Space size="large" wrap>
            <Form.Item
              name="deputyRequired"
              label={t('admin:settings.deputyRequired')}
              valuePropName="checked"
            >
              <Switch />
            </Form.Item>
            <Form.Item
              name="deputyRequiredThresholdMinutes"
              label={t('admin:settings.deputyThreshold')}
              rules={[{ required: true }]}
              {...err('deputyRequiredThresholdMinutes')}
            >
              <InputNumber min={0} step={480} disabled={!deputyRequired} />
            </Form.Item>
          </Space>
          <Typography.Title level={5}>{t('attendance:missingPunch.title')}</Typography.Title>
          <Space size="large" wrap>
            <Form.Item
              name="missingPunchDeadlineDays"
              label={t('admin:settings.missingPunchDeadline')}
              rules={[{ required: true }]}
              extra={t('admin:settings.missingPunchDeadlineHint')}
              {...err('missingPunchDeadlineDays')}
            >
              <InputNumber min={0} max={365} />
            </Form.Item>
            <Form.Item
              name="missingPunchMonthlyLimit"
              label={t('admin:settings.missingPunchLimit')}
              rules={[{ required: true }]}
              extra={t('admin:settings.missingPunchLimitHint')}
              {...err('missingPunchMonthlyLimit')}
            >
              <InputNumber min={0} max={31} />
            </Form.Item>
            <Form.Item
              name="missingPunchTimeSource"
              label={t('admin:settings.missingPunchTimeSource')}
              rules={[{ required: true }]}
              {...err('missingPunchTimeSource')}
            >
              <Select
                style={{ width: 200 }}
                options={Object.values(MissingPunchTimeSource).map((v) => ({
                  value: v,
                  label: t('admin:settings.timeSource.' + v),
                }))}
              />
            </Form.Item>
          </Space>
          {q.data?.updatedByName && (
            <Typography.Paragraph type="secondary">
              {t('admin:settings.updatedBy', {
                name: q.data.updatedByName,
                time: fmtDateTime(q.data.updatedAt),
              })}
            </Typography.Paragraph>
          )}
          <Button type="primary" htmlType="submit" loading={save.isPending}>
            {t('common:action.save')}
          </Button>
        </Form>
      </Card>

      <Card title={t('admin:settings.mail')} loading={mail.isLoading}>
        <Alert
          type="info"
          showIcon
          message={t('admin:settings.mailHint')}
          style={{ marginBottom: 16 }}
        />
        {mail.data && (
          <Descriptions column={2} size="small">
            <Descriptions.Item label="SMTP Host">{mail.data.host}</Descriptions.Item>
            <Descriptions.Item label="SMTP Port">{mail.data.port}</Descriptions.Item>
            <Descriptions.Item label="TLS">
              {mail.data.secure ? t('common:yes') : t('common:no')}
            </Descriptions.Item>
            <Descriptions.Item label="SMTP User">{mail.data.user ?? '-'}</Descriptions.Item>
            <Descriptions.Item label="From">
              {mail.data.fromName} &lt;{mail.data.fromAddress}&gt;
            </Descriptions.Item>
            <Descriptions.Item label={t('common:field.locale')}>
              {t('common:locale.' + mail.data.defaultLocale)}
            </Descriptions.Item>
          </Descriptions>
        )}
      </Card>
    </Space>
  );
}
