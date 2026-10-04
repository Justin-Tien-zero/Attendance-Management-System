import { Role, UserStatus, type UserDetail } from '@ams/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Card, Input, Popconfirm, Select, Space, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { departmentsApi, flattenDepartments, userApprovalPathApi } from '../../api/departments';
import { usersApi } from '../../api/users';
import { describeError } from '../../lib/errors';
import { fmtDate } from '../../lib/format';
import { ApprovalPathModal } from './ApprovalPathModal';
import { SuspendUserModal } from './SuspendUserModal';
import { UserFormModal } from './UserFormModal';

/** 使用者管理：篩選、分頁、新增、編輯、變更狀態、重送一次性密碼。 */
export function UsersPage() {
  const { t } = useTranslation(['admin', 'common']);
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [keyword, setKeyword] = useState('');
  const [departmentId, setDepartmentId] = useState<string | undefined>();
  const [status, setStatus] = useState<UserStatus | undefined>(UserStatus.ACTIVE);
  const [page, setPage] = useState(1);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<UserDetail | null>(null);
  const [statusTarget, setStatusTarget] = useState<UserDetail | null>(null);
  const [pathFor, setPathFor] = useState<UserDetail | null>(null);

  const params = { keyword: keyword || undefined, departmentId, status, page, pageSize: 20 };
  const q = useQuery({ queryKey: ['users', 'list', params], queryFn: () => usersApi.list(params) });
  const departments = useQuery({
    queryKey: ['departments', 'tree', true],
    queryFn: () => departmentsApi.tree(true),
  });

  const resend = useMutation({
    mutationFn: (id: string) => usersApi.resendCredentials(id),
    onSuccess: () => message.success(t('admin:users.resent')),
    onError: (err) => message.error(describeError(t, err)),
  });

  const columns: ColumnsType<UserDetail> = [
    { title: t('common:field.employeeNo'), dataIndex: 'employeeNo', width: 110 },
    {
      title: t('common:field.name'),
      render: (_, u) => (
        <Space size={4}>
          {u.name}
          {u.role === Role.ADMIN && <Tag color="gold">{t('common:role.admin')}</Tag>}
          {u.mustChangePassword && <Tag color="orange">{t('admin:users.mustChangePassword')}</Tag>}
        </Space>
      ),
    },
    { title: t('common:field.email'), dataIndex: 'email' },
    {
      title: t('common:field.department'),
      dataIndex: 'departmentName',
      render: (v: string | null) => v ?? '-',
    },
    {
      title: t('common:field.manager'),
      dataIndex: 'managerName',
      render: (v: string | null) => v ?? '-',
    },
    { title: t('common:field.hireDate'), dataIndex: 'hireDate', render: (v: string) => fmtDate(v) },
    {
      title: t('common:field.status'),
      dataIndex: 'status',
      render: (v: UserStatus) => (
        <Tag color={v === UserStatus.ACTIVE ? 'green' : 'default'}>{t('common:status.' + v)}</Tag>
      ),
    },
    {
      title: t('common:field.actions'),
      width: 360,
      render: (_, u) => (
        <Space size={4} wrap>
          <Button
            size="small"
            onClick={() => {
              setEditing(u);
              setFormOpen(true);
            }}
          >
            {t('common:action.edit')}
          </Button>
          <Button size="small" onClick={() => setStatusTarget(u)}>
            {t('admin:users.changeStatus')}
          </Button>
          <Button size="small" onClick={() => setPathFor(u)}>
            {t('admin:users.setPath')}
          </Button>
          {u.status === UserStatus.ACTIVE && (
            <Popconfirm
              title={t('admin:users.resendCredentials')}
              onConfirm={() => resend.mutate(u.id)}
            >
              <Button size="small">{t('admin:users.resendCredentials')}</Button>
            </Popconfirm>
          )}
        </Space>
      ),
    },
  ];

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Space style={{ justifyContent: 'space-between', width: '100%' }} wrap>
        <Typography.Title level={3} style={{ margin: 0 }}>
          {t('admin:users.title')}
        </Typography.Title>
        <Button
          type="primary"
          onClick={() => {
            setEditing(null);
            setFormOpen(true);
          }}
        >
          {t('admin:users.create')}
        </Button>
      </Space>

      <Card>
        <Space wrap style={{ marginBottom: 16 }}>
          <Input.Search
            allowClear
            placeholder={t('common:field.keyword')}
            style={{ width: 220 }}
            onSearch={(v) => {
              setKeyword(v);
              setPage(1);
            }}
          />
          <Select
            allowClear
            placeholder={t('common:field.department')}
            style={{ width: 200 }}
            value={departmentId}
            onChange={(v) => {
              setDepartmentId(v);
              setPage(1);
            }}
            options={flattenDepartments(departments.data ?? [])}
          />
          <Select
            allowClear
            placeholder={t('common:field.status')}
            style={{ width: 140 }}
            value={status}
            onChange={(v) => {
              setStatus(v);
              setPage(1);
            }}
            options={Object.values(UserStatus).map((s) => ({
              value: s,
              label: t('common:status.' + s),
            }))}
          />
        </Space>
        <Table<UserDetail>
          rowKey="id"
          loading={q.isLoading}
          columns={columns}
          dataSource={q.data?.items ?? []}
          pagination={{
            current: page,
            pageSize: 20,
            total: q.data?.total ?? 0,
            onChange: setPage,
            showSizeChanger: false,
          }}
          scroll={{ x: 1000 }}
        />
      </Card>

      <UserFormModal
        open={formOpen}
        onClose={() => {
          setFormOpen(false);
          void qc.invalidateQueries({ queryKey: ['users'] });
        }}
        editing={editing}
      />
      <SuspendUserModal
        open={!!statusTarget}
        onClose={() => setStatusTarget(null)}
        user={statusTarget}
      />
      <ApprovalPathModal
        target={
          pathFor
            ? {
                title: t('admin:users.setPathFor', { name: pathFor.name }),
                // 關卡數要用該員工所屬部門的規則推算，不是全域規則
                departmentId: pathFor.departmentId ?? undefined,
                load: () => userApprovalPathApi.get(pathFor.id),
                save: (ids) => userApprovalPathApi.set(pathFor.id, ids),
                emptyHint: t('admin:org.pathFallbackDepartment'),
                queryKey: ['users', 'approval-path', pathFor.id],
              }
            : null
        }
        onClose={() => setPathFor(null)}
      />
    </Space>
  );
}
