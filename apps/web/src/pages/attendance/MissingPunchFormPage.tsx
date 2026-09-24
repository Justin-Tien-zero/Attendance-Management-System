import {
  ALL_MISSING_PUNCH_SIDES,
  MissingPunchSide,
  MissingPunchTimeSource,
  type CreateMissingPunchRequestInput,
} from '@ams/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Card, DatePicker, Form, Input, Radio, Space, TimePicker } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { missingPunchesApi } from '../../api/missingPunches';
import { describeError, fieldErrorMap } from '../../lib/errors';
import { useState } from 'react';

interface Values {
  workDate: Dayjs;
  side: MissingPunchSide;
  punchTime?: Dayjs;
  reason: string;
}

/**
 * 補卡申請。
 *
 * 時刻欄位是否顯示由伺服端的規則決定：套用班表模式時不顯示，
 * 由伺服端以班表時刻填入，前端只顯示會被套用的時刻供確認。
 */
export function MissingPunchFormPage() {
  const { t } = useTranslation(['attendance', 'common']);
  const { message } = App.useApp();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [form] = Form.useForm<Values>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  // 由出勤紀錄頁的「申請補卡」帶入
  const initialDate = searchParams.get('workDate');
  const initialSide = searchParams.get('side') as MissingPunchSide | null;

  const workDate =
    Form.useWatch('workDate', form) ?? (initialDate ? dayjs(initialDate) : undefined);
  const side = Form.useWatch('side', form) ?? initialSide ?? MissingPunchSide.CLOCK_OUT;

  const quota = useQuery({
    queryKey: ['missing-punches', 'quota', workDate?.format('YYYY-MM-DD'), side],
    queryFn: () => missingPunchesApi.quota(workDate!.format('YYYY-MM-DD'), side),
    enabled: !!workDate,
  });
  const usesSchedule = quota.data?.timeSource === MissingPunchTimeSource.SCHEDULE;

  const submit = useMutation({
    mutationFn: (v: Values) => {
      const input: CreateMissingPunchRequestInput = {
        workDate: v.workDate.format('YYYY-MM-DD'),
        side: v.side,
        reason: v.reason,
        ...(usesSchedule || !v.punchTime ? {} : { punchTime: v.punchTime.format('HH:mm') }),
      };
      return missingPunchesApi.create(input);
    },
    onSuccess: (r) => {
      message.success(t('common:message.submitted'));
      navigate('/missing-punches/' + r.id);
    },
    onError: (err) => {
      setFieldErrors(fieldErrorMap(t, err));
      message.error(describeError(t, err));
    },
  });

  const err = (k: string) => ({
    validateStatus: fieldErrors[k] ? ('error' as const) : undefined,
    help: fieldErrors[k],
  });

  return (
    <Card title={t('attendance:missingPunch.new')} style={{ maxWidth: 720 }}>
      <Form<Values>
        form={form}
        layout="vertical"
        initialValues={{
          ...(initialDate ? { workDate: dayjs(initialDate) } : {}),
          side: initialSide ?? MissingPunchSide.CLOCK_OUT,
        }}
        onFinish={(v) => submit.mutate(v)}
      >
        <Form.Item
          name="workDate"
          label={t('attendance:missingPunch.workDate')}
          rules={[{ required: true }]}
          extra={
            quota.data
              ? quota.data.deadlineDays > 0
                ? t('attendance:missingPunch.deadlineHint', { days: quota.data.deadlineDays })
                : t('attendance:missingPunch.deadlineUnlimited')
              : undefined
          }
          {...err('workDate')}
        >
          <DatePicker
            style={{ width: '100%' }}
            format="YYYY-MM-DD"
            // 補卡只能針對過去的日期
            disabledDate={(d) => d.isAfter(dayjs(), 'day')}
          />
        </Form.Item>

        <Form.Item
          name="side"
          label={t('attendance:missingPunch.side.label')}
          rules={[{ required: true }]}
          {...err('side')}
        >
          <Radio.Group optionType="button" buttonStyle="solid">
            {ALL_MISSING_PUNCH_SIDES.map((s) => (
              <Radio.Button key={s} value={s}>
                {t('attendance:missingPunch.side.' + s)}
              </Radio.Button>
            ))}
          </Radio.Group>
        </Form.Item>

        {usesSchedule ? (
          <Alert
            type="info"
            showIcon
            style={{ marginBottom: 16 }}
            message={t('attendance:missingPunch.scheduleHint', {
              time: quota.data?.scheduledTime ?? '',
            })}
          />
        ) : (
          <Form.Item
            name="punchTime"
            label={t('attendance:missingPunch.punchTime')}
            rules={[{ required: true }]}
            {...err('punchTime')}
          >
            <TimePicker format="HH:mm" minuteStep={1} style={{ width: '100%' }} />
          </Form.Item>
        )}

        {quota.data && (
          <Alert
            type={quota.data.remaining === 0 ? 'warning' : 'info'}
            showIcon
            style={{ marginBottom: 16 }}
            message={
              quota.data.monthlyLimit === 0
                ? t('attendance:missingPunch.quotaUnlimited')
                : t('attendance:missingPunch.quotaUsed', {
                    used: quota.data.used,
                    limit: quota.data.monthlyLimit,
                  })
            }
            description={
              quota.data.remaining !== null
                ? t('attendance:missingPunch.quotaRemaining', { remaining: quota.data.remaining })
                : undefined
            }
          />
        )}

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
