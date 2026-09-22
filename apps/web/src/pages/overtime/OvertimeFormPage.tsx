import { CompensationType } from '@ams/shared';
import { useMutation } from '@tanstack/react-query';
import { Alert, App, Button, Card, DatePicker, Form, Input, Radio, Space } from 'antd';
import type { Dayjs } from 'dayjs';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { overtimesApi } from '../../api/overtimes';
import { describeError, extractApiError } from '../../lib/errors';

interface Values {
  range: [Dayjs, Dayjs];
  reason: string;
  compensationType: CompensationType;
}

/** 加班申請：補償方式必選；時段衝突由伺服端回傳代碼並即時顯示。 */
export function OvertimeFormPage() {
  const { t } = useTranslation(['overtime', 'common']);
  const { message } = App.useApp();
  const navigate = useNavigate();
  const [conflict, setConflict] = useState<string | null>(null);

  const submit = useMutation({
    mutationFn: (v: Values) =>
      overtimesApi.create({
        startAt: v.range[0].toISOString(),
        endAt: v.range[1].toISOString(),
        reason: v.reason,
        compensationType: v.compensationType,
      }),
    onSuccess: (r) => {
      message.success(t('common:message.submitted'));
      navigate('/overtimes/' + r.id);
    },
    onError: (err) => {
      const api = extractApiError(err);
      // 時段類衝突以顯眼的提示留在表單上，其餘用 toast
      if (api && /overlap|limit|out_of_range/.test(api.code)) setConflict(describeError(t, err));
      else message.error(describeError(t, err));
    },
  });

  return (
    <Card title={t('overtime:new')} style={{ maxWidth: 640 }}>
      <Alert type="info" showIcon message={t('overtime:form.hint')} style={{ marginBottom: 16 }} />
      {conflict && <Alert type="error" showIcon message={conflict} style={{ marginBottom: 16 }} />}
      <Form<Values>
        layout="vertical"
        onFinish={(v) => submit.mutate(v)}
        onValuesChange={() => setConflict(null)}
        initialValues={{ compensationType: CompensationType.COMP_OFF }}
      >
        <Form.Item name="range" label={t('common:field.period')} rules={[{ required: true }]}>
          <DatePicker.RangePicker
            showTime={{ format: 'HH:mm', minuteStep: 30 }}
            format="YYYY-MM-DD HH:mm"
            style={{ width: '100%' }}
          />
        </Form.Item>
        <Form.Item
          name="compensationType"
          label={t('overtime:compensation.label')}
          rules={[{ required: true }]}
        >
          <Radio.Group
            options={[
              { value: CompensationType.COMP_OFF, label: t('overtime:compensation.comp_off') },
              { value: CompensationType.PAYMENT, label: t('overtime:compensation.payment') },
            ]}
          />
        </Form.Item>
        <Form.Item name="reason" label={t('common:field.reason')} rules={[{ required: true }]}>
          <Input.TextArea rows={3} maxLength={500} />
        </Form.Item>
        <Space>
          <Button type="primary" htmlType="submit" loading={submit.isPending}>
            {t('common:action.submit')}
          </Button>
          <Button onClick={() => navigate(-1)}>{t('common:action.cancel')}</Button>
        </Space>
      </Form>
    </Card>
  );
}
