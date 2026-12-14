import { HolidayType, type HolidayInput } from '@ams/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App,
  Badge,
  Button,
  Calendar,
  Card,
  DatePicker,
  Form,
  Input,
  Modal,
  Popconfirm,
  Select,
  Space,
  Typography,
} from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { holidaysApi, type HolidayItem } from '../../api/admin';
import { describeError, fieldErrorMap } from '../../lib/errors';

interface Values {
  date: Dayjs;
  name: string;
  type: HolidayType;
}

/** 解析「日期,名稱,類型」文字為匯入項目；格式不符的行會被略過。 */
function parseImportText(text: string): HolidayInput[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => line.split(/[,\t]/).map((s) => s.trim()))
    .filter(
      (cols) =>
        cols.length >= 3 &&
        /^\d{4}-\d{2}-\d{2}$/.test(cols[0]) &&
        cols[1] &&
        Object.values(HolidayType).includes(cols[2] as HolidayType),
    )
    .map((cols) => ({ date: cols[0], name: cols[1], type: cols[2] as HolidayType }));
}

/** 行事曆管理：以月曆呈現假日／補班日，支援單筆編輯與年度批次匯入。 */
export function HolidaysPage() {
  const { t } = useTranslation(['admin', 'common']);
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [month, setMonth] = useState(dayjs());
  const [form] = Form.useForm<Values>();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<HolidayItem | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');

  // 一次抓整年，切換月份不需重新查詢
  const from = month.startOf('year').format('YYYY-MM-DD');
  const to = month.endOf('year').format('YYYY-MM-DD');
  const q = useQuery({
    queryKey: ['holidays', from, to],
    queryFn: () => holidaysApi.list(from, to),
  });
  const byDate = useMemo(() => new Map((q.data ?? []).map((h) => [h.date, h])), [q.data]);
  const invalidate = () => void qc.invalidateQueries({ queryKey: ['holidays'] });

  const openForm = (h: HolidayItem | null, date?: Dayjs) => {
    setEditing(h);
    setFieldErrors({});
    setOpen(true);
    setTimeout(() => {
      if (h) form.setFieldsValue({ date: dayjs(h.date), name: h.name, type: h.type });
      else {
        form.resetFields();
        form.setFieldsValue({ date: date ?? month, type: HolidayType.HOLIDAY });
      }
    });
  };

  const save = useMutation({
    mutationFn: async (v: Values) => {
      const input: HolidayInput = { date: v.date.format('YYYY-MM-DD'), name: v.name, type: v.type };
      if (editing) await holidaysApi.update(editing.id, input);
      else await holidaysApi.create(input);
    },
    onSuccess: () => {
      message.success(t('common:message.saved'));
      setOpen(false);
      invalidate();
    },
    onError: (err) => {
      setFieldErrors(fieldErrorMap(t, err));
      message.error(describeError(t, err));
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => holidaysApi.remove(id),
    onSuccess: () => {
      message.success(t('common:message.deleted'));
      setOpen(false);
      invalidate();
    },
    onError: (err) => message.error(describeError(t, err)),
  });
  const importItems = useMemo(() => parseImportText(importText), [importText]);
  const doImport = useMutation({
    mutationFn: () => holidaysApi.import({ items: importItems }),
    onSuccess: (res) => {
      message.success(
        t('admin:holidays.importResult', { created: res.created, skipped: res.skipped }),
      );
      setImportOpen(false);
      setImportText('');
      invalidate();
    },
    onError: (err) => message.error(describeError(t, err)),
  });

  const err = (name: string) =>
    fieldErrors[name] ? { validateStatus: 'error' as const, help: fieldErrors[name] } : {};

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Space style={{ justifyContent: 'space-between', width: '100%' }} wrap>
        <Typography.Title level={3} style={{ margin: 0 }}>
          {t('admin:holidays.title')}
        </Typography.Title>
        <Space>
          <Button onClick={() => setImportOpen(true)}>{t('admin:holidays.import')}</Button>
          <Button type="primary" onClick={() => openForm(null)}>
            {t('admin:holidays.create')}
          </Button>
        </Space>
      </Space>

      <Card loading={q.isLoading}>
        <Calendar
          value={month}
          onPanelChange={setMonth}
          onSelect={(d, info) => {
            if (info.source !== 'date') {
              setMonth(d);
              return;
            }
            const h = byDate.get(d.format('YYYY-MM-DD'));
            openForm(h ?? null, d);
          }}
          cellRender={(d, info) => {
            if (info.type !== 'date') return null;
            const h = byDate.get(d.format('YYYY-MM-DD'));
            return h ? (
              <Badge
                status={h.type === HolidayType.HOLIDAY ? 'error' : 'processing'}
                text={h.name}
              />
            ) : null;
          }}
        />
      </Card>

      <Modal
        open={open}
        title={editing ? t('common:action.edit') : t('admin:holidays.create')}
        onCancel={() => setOpen(false)}
        destroyOnHidden
        footer={
          <Space>
            {editing && (
              <Popconfirm
                title={t('common:message.confirmDelete')}
                onConfirm={() => remove.mutate(editing.id)}
              >
                <Button danger loading={remove.isPending}>
                  {t('common:action.delete')}
                </Button>
              </Popconfirm>
            )}
            <Button onClick={() => setOpen(false)}>{t('common:action.cancel')}</Button>
            <Button type="primary" loading={save.isPending} onClick={() => form.submit()}>
              {t('common:action.save')}
            </Button>
          </Space>
        }
      >
        <Form form={form} layout="vertical" onFinish={(v) => save.mutate(v)}>
          <Form.Item
            name="date"
            label={t('common:field.date')}
            rules={[{ required: true }]}
            {...err('date')}
          >
            <DatePicker style={{ width: '100%' }} disabled={!!editing} />
          </Form.Item>
          <Form.Item
            name="name"
            label={t('common:field.entityName')}
            rules={[{ required: true }]}
            {...err('name')}
          >
            <Input />
          </Form.Item>
          <Form.Item name="type" label={t('common:field.type')} rules={[{ required: true }]}>
            <Select
              options={Object.values(HolidayType).map((v) => ({
                value: v,
                label: t('admin:holidays.type.' + v),
              }))}
            />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        open={importOpen}
        title={t('admin:holidays.import')}
        onCancel={() => setImportOpen(false)}
        onOk={() => doImport.mutate()}
        okButtonProps={{ disabled: importItems.length === 0 }}
        confirmLoading={doImport.isPending}
      >
        <Space direction="vertical" style={{ width: '100%' }}>
          <Alert type="info" showIcon message={t('admin:holidays.importHint')} />
          <Input.TextArea
            rows={10}
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            placeholder={'2026-01-01,New Year,holiday\n2026-02-07,Makeup,makeup_workday'}
          />
          <Typography.Text type="secondary">
            {importItems.length} / {importText.split(/\r?\n/).filter((l) => l.trim()).length}
          </Typography.Text>
        </Space>
      </Modal>
    </Space>
  );
}
