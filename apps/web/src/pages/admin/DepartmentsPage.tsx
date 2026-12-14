import type { DepartmentNode } from '@ams/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  App,
  Button,
  Card,
  Form,
  Input,
  Modal,
  Segmented,
  Select,
  Space,
  Switch,
  Tag,
  Tree,
  Typography,
} from 'antd';
import type { DataNode } from 'antd/es/tree';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { departmentsApi, flattenDepartments } from '../../api/departments';
import { describeError, fieldErrorMap } from '../../lib/errors';
import { OrgTreePanel } from './OrgTreePanel';

/** 兩種模式作用於同一份資料，切換只換呈現方式。 */
type Mode = 'list' | 'tree';

interface Values {
  name: string;
  parentId?: string | null;
  isActive?: boolean;
}

/** 部門管理：樹狀呈現階層，支援新增、編輯與停用；環路由伺服端檢查並回傳錯誤代碼。 */
export function DepartmentsPage() {
  const { t } = useTranslation(['admin', 'common']);
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [form] = Form.useForm<Values>();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<DepartmentNode | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [mode, setMode] = useState<Mode>('list');

  const q = useQuery({
    queryKey: ['departments', 'tree', true],
    queryFn: () => departmentsApi.tree(true),
  });

  const treeData = useMemo(() => {
    const build = (nodes: DepartmentNode[]): DataNode[] =>
      nodes.map((n) => ({
        key: n.id,
        title: (
          <Space size={6}>
            <span style={{ color: n.isActive ? undefined : 'var(--ink-soft)' }}>{n.name}</span>
            <Tag>{t('admin:departments.members', { count: n.memberCount })}</Tag>
            {!n.isActive && <Tag color="default">{t('common:status.disabled')}</Tag>}
            <Button
              type="link"
              size="small"
              onClick={(e) => {
                e.stopPropagation();
                startEdit(n);
              }}
            >
              {t('common:action.edit')}
            </Button>
          </Space>
        ),
        children: build(n.children),
      }));
    return build(q.data ?? []);
  }, [q.data, t]);

  const startEdit = (n: DepartmentNode | null) => {
    setEditing(n);
    setFieldErrors({});
    setOpen(true);
  };

  useEffect(() => {
    if (!open) return;
    if (editing)
      form.setFieldsValue({
        name: editing.name,
        parentId: editing.parentId,
        isActive: editing.isActive,
      });
    else {
      form.resetFields();
      form.setFieldsValue({ isActive: true });
    }
  }, [open, editing, form]);

  const save = useMutation({
    mutationFn: async (v: Values) => {
      if (editing)
        await departmentsApi.update(editing.id, {
          name: v.name,
          parentId: v.parentId ?? null,
          isActive: v.isActive,
        });
      else await departmentsApi.create({ name: v.name, parentId: v.parentId ?? null });
    },
    onSuccess: () => {
      message.success(t('common:message.saved'));
      setOpen(false);
      void qc.invalidateQueries({ queryKey: ['departments'] });
    },
    onError: (err) => {
      setFieldErrors(fieldErrorMap(t, err));
      message.error(describeError(t, err));
    },
  });

  const err = (name: string) =>
    fieldErrors[name] ? { validateStatus: 'error' as const, help: fieldErrors[name] } : {};
  // 自己與自己的子孫不可作為上層
  const excluded = useMemo(() => {
    if (!editing) return new Set<string>();
    const ids = new Set<string>();
    const walk = (n: DepartmentNode) => {
      ids.add(n.id);
      n.children.forEach(walk);
    };
    walk(editing);
    return ids;
  }, [editing]);
  const parentOptions = flattenDepartments(q.data ?? []).filter((o) => !excluded.has(o.value));

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Space style={{ justifyContent: 'space-between', width: '100%' }} wrap>
        <Typography.Title level={3} style={{ margin: 0 }}>
          {t('admin:departments.title')}
        </Typography.Title>
        <Button type="primary" onClick={() => startEdit(null)}>
          {t('admin:departments.create')}
        </Button>
      </Space>
      {/* 兩種模式作用於同一份資料，切換只換呈現方式；
          清單模式的內容與行為維持原狀，樹狀模式是額外加上去的 */}
      <Segmented<Mode>
        value={mode}
        onChange={setMode}
        options={[
          { label: t('admin:org.modeList'), value: 'list' },
          { label: t('admin:org.modeTree'), value: 'tree' },
        ]}
      />

      {/* 這個世界沒有卡片：剖面圖直接畫在紙上。清單模式維持原本的容器不動 */}
      {mode === 'tree' ? (
        <OrgTreePanel onEdit={startEdit} />
      ) : (
        <Card loading={q.isLoading}>
          {treeData.length === 0 ? (
            <Typography.Text type="secondary">{t('common:message.empty')}</Typography.Text>
          ) : (
            <Tree treeData={treeData} defaultExpandAll selectable={false} showLine />
          )}
        </Card>
      )}

      <Modal
        open={open}
        title={editing ? t('common:action.edit') : t('admin:departments.create')}
        onCancel={() => setOpen(false)}
        onOk={() => form.submit()}
        confirmLoading={save.isPending}
        destroyOnHidden
      >
        <Form form={form} layout="vertical" onFinish={(v) => save.mutate(v)}>
          <Form.Item
            name="name"
            label={t('common:field.entityName')}
            rules={[{ required: true }]}
            {...err('name')}
          >
            <Input />
          </Form.Item>
          <Form.Item name="parentId" label={t('admin:departments.parent')} {...err('parentId')}>
            <Select
              allowClear
              showSearch
              optionFilterProp="label"
              placeholder={t('admin:departments.root')}
              options={parentOptions}
            />
          </Form.Item>
          {editing && (
            <Form.Item name="isActive" label={t('common:field.status')} valuePropName="checked">
              <Switch
                checkedChildren={t('common:status.enabled')}
                unCheckedChildren={t('common:status.disabled')}
              />
            </Form.Item>
          )}
        </Form>
      </Modal>
    </Space>
  );
}
