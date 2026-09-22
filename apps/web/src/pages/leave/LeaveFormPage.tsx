import { UploadOutlined } from '@ant-design/icons';
import { LeaveUnit, type LeaveDurationPreview } from '@ams/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Alert,
  App,
  Button,
  Card,
  DatePicker,
  Descriptions,
  Form,
  Input,
  Select,
  Space,
  TimePicker,
  Typography,
  Upload,
} from 'antd';
import type { Dayjs } from 'dayjs';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { leavesApi } from '../../api/leaves';
import { settingsApi } from '../../api/settings';
import { useAuth } from '../../auth/AuthContext';
import { LeaveUnitPicker, timePickerLimitsFor } from '../../components/LeaveUnitPicker';
import { UserSelect } from '../../components/UserSelect';
import { describeError, fieldErrorMap } from '../../lib/errors';
import { fmtDateTime, fmtMinutes, leaveTypeLabel } from '../../lib/format';

interface Values {
  leaveTypeId: string;
  unit: LeaveUnit;
  /** 整天可為日期區間，其餘單位只取第一個元素 */
  dates: [Dayjs, Dayjs] | Dayjs;
  /** 僅小時假使用 */
  times?: [Dayjs, Dayjs];
  reason: string;
  deputyId?: string;
}

/** 把表單值整理成 API 需要的請假期間。 */
function toPeriod(v: Values) {
  const range = Array.isArray(v.dates) ? v.dates : [v.dates, v.dates];
  const startDate = range[0].format('YYYY-MM-DD');
  return {
    unit: v.unit,
    startDate,
    ...(v.unit === LeaveUnit.FULL_DAY ? { endDate: range[1].format('YYYY-MM-DD') } : {}),
    ...(v.unit === LeaveUnit.HOURLY && v.times
      ? { startTime: v.times[0].format('HH:mm'), endTime: v.times[1].format('HH:mm') }
      : {}),
  };
}

/** 請假申請：即時試算時數與可用額度，額度不足時於送出前即提示。 */
export function LeaveFormPage() {
  const { t } = useTranslation(['leave', 'common']);
  const { message } = App.useApp();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [form] = Form.useForm<Values>();
  const [preview, setPreview] = useState<LeaveDurationPreview | null>(null);
  const [attachment, setAttachment] = useState<{ id: string; fileName: string } | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const types = useQuery({ queryKey: ['leave-types'], queryFn: leavesApi.types });
  const settings = useQuery({ queryKey: ['settings'], queryFn: settingsApi.get });
  const leaveTypeId = Form.useWatch('leaveTypeId', form);
  const unit = Form.useWatch('unit', form) as LeaveUnit | undefined;
  const selectedType = types.data?.find((x) => x.id === leaveTypeId);
  const allowedUnits = selectedType?.allowedUnits;

  // 換假別後若目前單位不在允許清單內，改選第一個可用的單位
  useEffect(() => {
    if (!allowedUnits?.length) return;
    if (!unit || !allowedUnits.includes(unit)) {
      form.setFieldValue('unit', allowedUnits[0]);
      setPreview(null);
    }
  }, [allowedUnits, unit, form]);

  const runPreview = useMutation({
    mutationFn: async () => {
      const v = (await form.validateFields([
        'leaveTypeId',
        'unit',
        'dates',
        ...(unit === LeaveUnit.HOURLY ? ['times'] : []),
      ])) as Values;
      return leavesApi.preview({ leaveTypeId: v.leaveTypeId, ...toPeriod(v) });
    },
    onSuccess: setPreview,
    onError: (err) => message.error(describeError(t, err)),
  });

  const submit = useMutation({
    mutationFn: (v: Values) =>
      leavesApi.create({
        leaveTypeId: v.leaveTypeId,
        ...toPeriod(v),
        reason: v.reason,
        ...(v.deputyId ? { deputyId: v.deputyId } : {}),
        ...(attachment ? { attachmentId: attachment.id } : {}),
      }),
    onSuccess: (r) => {
      message.success(t('common:message.submitted'));
      navigate('/leaves/' + r.id);
    },
    onError: (err) => {
      setFieldErrors(fieldErrorMap(t, err));
      message.error(describeError(t, err));
    },
  });

  const threshold = settings.data?.deputyRequiredThresholdMinutes ?? 0;
  const deputyRequired =
    !!settings.data?.deputyRequired && !!preview && preview.totalMinutes > threshold;
  const err = (k: string) => ({
    validateStatus: fieldErrors[k] ? ('error' as const) : undefined,
    help: fieldErrors[k],
  });

  return (
    <Card title={t('leave:new')} style={{ maxWidth: 760 }}>
      <Form<Values>
        form={form}
        layout="vertical"
        onFinish={(v) => submit.mutate(v)}
        onValuesChange={() => setPreview(null)}
      >
        <Form.Item
          name="leaveTypeId"
          label={t('common:field.leaveType')}
          rules={[{ required: true }]}
          {...err('leaveTypeId')}
        >
          <Select
            loading={types.isLoading}
            options={(types.data ?? [])
              .filter((x) => x.isActive)
              .map((x) => ({ value: x.id, label: leaveTypeLabel(t, x.code, x.customName) }))}
          />
        </Form.Item>
        <Form.Item
          name="unit"
          label={t('leave:unit.label')}
          rules={[{ required: true }]}
          {...err('unit')}
        >
          <LeaveUnitPicker allowedUnits={allowedUnits} />
        </Form.Item>

        <Form.Item
          name="dates"
          label={t('common:field.date')}
          rules={[{ required: true }]}
          extra={unit !== LeaveUnit.HOURLY ? t('leave:unit.derivedHint') : undefined}
          {...err('startDate')}
        >
          {unit === LeaveUnit.FULL_DAY ? (
            <DatePicker.RangePicker format="YYYY-MM-DD" style={{ width: '100%' }} />
          ) : (
            <DatePicker format="YYYY-MM-DD" style={{ width: '100%' }} />
          )}
        </Form.Item>

        {unit === LeaveUnit.HOURLY && (
          <Form.Item
            name="times"
            label={t('common:field.period')}
            rules={[{ required: true }]}
            {...err('startTime')}
          >
            <TimePicker.RangePicker
              format="HH:mm"
              {...timePickerLimitsFor(selectedType?.minimumUnitMinutes)}
              style={{ width: '100%' }}
            />
          </Form.Item>
        )}

        <Space style={{ marginBottom: 16 }}>
          <Button onClick={() => runPreview.mutate()} loading={runPreview.isPending}>
            {t('leave:form.preview')}
          </Button>
        </Space>

        {preview && (
          <Alert
            type={preview.sufficient ? 'success' : 'error'}
            showIcon
            style={{ marginBottom: 16 }}
            message={preview.sufficient ? t('leave:form.sufficient') : t('leave:form.insufficient')}
            description={
              <Descriptions size="small" column={1}>
                <Descriptions.Item label={t('common:field.period')}>
                  {t('leave:unit.derivedPeriod', {
                    start: fmtDateTime(preview.startAt),
                    end: fmtDateTime(preview.endAt),
                  })}
                </Descriptions.Item>
                <Descriptions.Item label={t('leave:form.totalMinutes')}>
                  {fmtMinutes(t, preview.totalMinutes)}
                </Descriptions.Item>
                {preview.availableMinutes !== null && (
                  <Descriptions.Item label={t('leave:form.available')}>
                    {fmtMinutes(t, preview.availableMinutes)}
                  </Descriptions.Item>
                )}
                {preview.reservedMinutes > 0 && (
                  <Descriptions.Item label={t('leave:form.reserved')}>
                    {fmtMinutes(t, preview.reservedMinutes)}
                  </Descriptions.Item>
                )}
                <Descriptions.Item label={t('leave:form.breakdown')}>
                  {preview.breakdown.length === 0
                    ? t('leave:form.noWorkingDay')
                    : preview.breakdown
                        .map((b) => `${b.date} ${fmtMinutes(t, b.minutes)}`)
                        .join('、')}
                </Descriptions.Item>
              </Descriptions>
            }
          />
        )}

        <Form.Item name="reason" label={t('common:field.reason')} rules={[{ required: true }]}>
          <Input.TextArea rows={3} maxLength={500} />
        </Form.Item>

        <Form.Item
          name="deputyId"
          label={deputyRequired ? t('common:field.deputy') : t('leave:form.deputyOptional')}
          extra={
            settings.data?.deputyRequired
              ? t('leave:form.deputyHint', { hours: threshold / 60 })
              : undefined
          }
          rules={deputyRequired ? [{ required: true }] : []}
        >
          <UserSelect excludeIds={user ? [user.id] : []} />
        </Form.Item>

        <Form.Item
          label={t('common:field.attachment')}
          extra={
            selectedType?.requiresAttachment
              ? t('leave:form.attachmentRequired')
              : t('leave:attachment.hint', { mb: 10 })
          }
        >
          <Upload
            maxCount={1}
            accept="image/jpeg,image/png,image/webp,application/pdf"
            customRequest={async ({ file, onSuccess, onError }) => {
              try {
                const a = await leavesApi.uploadAttachment(file as File);
                setAttachment(a);
                onSuccess?.(a);
              } catch (e) {
                message.error(describeError(t, e));
                onError?.(e as Error);
              }
            }}
            onRemove={() => setAttachment(null)}
          >
            <Button icon={<UploadOutlined />}>{t('leave:attachment.upload')}</Button>
          </Upload>
          {attachment && <Typography.Text type="secondary">{attachment.fileName}</Typography.Text>}
        </Form.Item>

        <Space>
          <Button
            type="primary"
            htmlType="submit"
            loading={submit.isPending}
            disabled={!!preview && !preview.sufficient}
          >
            {t('common:action.submit')}
          </Button>
          <Button onClick={() => navigate(-1)}>{t('common:action.cancel')}</Button>
        </Space>
      </Form>
    </Card>
  );
}
