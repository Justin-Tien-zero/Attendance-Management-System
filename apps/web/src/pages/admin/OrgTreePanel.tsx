import type { DepartmentNode } from '@ams/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Modal, Select, Space, Tag, Tree, Typography } from 'antd';
import type { DataNode } from 'antd/es/tree';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { departmentsApi } from '../../api/departments';
import { usersApi } from '../../api/users';
import { describeError } from '../../lib/errors';
import { ApprovalPathModal } from './ApprovalPathModal';

/**
 * 視覺化組織樹。
 *
 * 與清單模式共用同一組 API——搬移就是「修改上層」，因此環路檢查只有伺服端那一份。
 * 前端在拖曳時先擋掉明顯非法的目標只是為了手感，不是防線：伺服端拒絕時樹會還原。
 */

interface Props {
  /** 清單模式的編輯表單，樹上的「編輯」沿用同一個，兩種模式不會各自長出一套 */
  onEdit: (node: DepartmentNode | null) => void;
}

export function OrgTreePanel({ onEdit }: Props) {
  const { t } = useTranslation(['admin', 'common']);
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [managerFor, setManagerFor] = useState<DepartmentNode | null>(null);
  const [pathFor, setPathFor] = useState<DepartmentNode | null>(null);

  const q = useQuery({
    queryKey: ['departments', 'tree', true],
    queryFn: () => departmentsApi.tree(true),
  });

  const refresh = () => void qc.invalidateQueries({ queryKey: ['departments'] });

  const move = useMutation({
    mutationFn: (v: { id: string; parentId: string | null }) =>
      departmentsApi.update(v.id, { parentId: v.parentId }),
    onSuccess: () => {
      message.success(t('common:message.saved'));
      refresh();
    },
    // 伺服端拒絕（例如搬成環路）時重新取樹，讓畫面回到真實狀態
    onError: (err) => {
      message.error(describeError(t, err));
      refresh();
    },
  });

  const byId = useMemo(() => {
    const map = new Map<string, DepartmentNode>();
    const walk = (nodes: DepartmentNode[]) =>
      nodes.forEach((n) => {
        map.set(n.id, n);
        walk(n.children);
      });
    walk(q.data ?? []);
    return map;
  }, [q.data]);

  /** 子孫集合。拖曳時用來先擋掉把父部門放進自己底下的操作 */
  const descendantsOf = (id: string): Set<string> => {
    const out = new Set<string>();
    const walk = (n: DepartmentNode) => {
      out.add(n.id);
      n.children.forEach(walk);
    };
    const node = byId.get(id);
    if (node) walk(node);
    return out;
  };

  const treeData = useMemo(() => {
    const build = (nodes: DepartmentNode[]): DataNode[] =>
      nodes.map((n) => ({
        key: n.id,
        title: (
          <Space size={6} wrap>
            <span style={{ opacity: n.isActive ? 1 : 0.5 }}>{n.name}</span>
            <Tag>{t('admin:departments.members', { count: n.memberCount })}</Tag>
            {!n.isActive && <Tag>{t('common:status.suspended')}</Tag>}
            <span className="wb-muted" style={{ fontSize: '0.6875rem' }}>
              {n.managerName
                ? t('admin:org.managerIs', { name: n.managerName })
                : t('admin:org.noManager')}
            </span>
            {n.approvalPathLength > 0 && (
              <Tag>{t('admin:org.pathSteps', { count: n.approvalPathLength })}</Tag>
            )}
            <Button type="link" size="small" onClick={() => onEdit(n)}>
              {t('common:action.edit')}
            </Button>
            <Button type="link" size="small" onClick={() => setManagerFor(n)}>
              {t('admin:org.setManager')}
            </Button>
            <Button type="link" size="small" onClick={() => setPathFor(n)}>
              {t('admin:org.setPath')}
            </Button>
          </Space>
        ),
        children: build(n.children),
      }));
    return build(q.data ?? []);
  }, [q.data, t]);

  if (q.isLoading) return null;
  if ((q.data ?? []).length === 0)
    return <Typography.Text type="secondary">{t('common:message.empty')}</Typography.Text>;

  return (
    <>
      <Typography.Paragraph type="secondary" style={{ fontSize: 'var(--t-record)' }}>
        {t('admin:org.dragHint')}
      </Typography.Paragraph>
      <Tree
        treeData={treeData}
        defaultExpandAll
        selectable={false}
        showLine
        draggable
        blockNode
        allowDrop={({ dragNode, dropNode, dropPosition }) => {
          // 放到自己的子孫底下會成環；伺服端也會擋，這裡只是避免無謂的往返
          if (dropPosition === 0 && descendantsOf(String(dragNode.key)).has(String(dropNode.key)))
            return false;
          return true;
        }}
        onDrop={(info) => {
          const dragId = String(info.dragNode.key);
          const dropId = String(info.node.key);
          // dropToGap 代表放在節點之間：視為移到該節點的同層，即其上層底下
          const parentId = info.dropToGap ? (byId.get(dropId)?.parentId ?? null) : dropId;
          if (byId.get(dragId)?.parentId === parentId) return;
          move.mutate({ id: dragId, parentId });
        }}
      />

      <ManagerModal node={managerFor} onClose={() => setManagerFor(null)} onSaved={refresh} />
      <ApprovalPathModal
        target={
          pathFor
            ? {
                title: t('admin:org.setPathFor', { name: pathFor.name }),
                departmentId: pathFor.id,
                load: () => departmentsApi.approvalPath(pathFor.id),
                save: (ids) => departmentsApi.setApprovalPath(pathFor.id, ids),
                emptyHint: t('admin:org.pathFallbackChain'),
                queryKey: ['departments', 'approval-path', pathFor.id],
              }
            : null
        }
        onClose={() => setPathFor(null)}
        onSaved={refresh}
      />
    </>
  );
}

/** 設定部門主管。顯示有幾條路徑引用本部門，換人的影響範圍不該用猜的。 */
function ManagerModal({
  node,
  onClose,
  onSaved,
}: {
  node: DepartmentNode | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation(['admin', 'common']);
  const { message } = App.useApp();
  const [managerId, setManagerId] = useState<string | null>(null);

  const users = useQuery({
    queryKey: ['users', 'active-options'],
    queryFn: () => usersApi.list({ status: 'active', page: 1, pageSize: 200 }),
    enabled: node !== null,
  });

  const save = useMutation({
    mutationFn: () => departmentsApi.update(node!.id, { managerId }),
    onSuccess: () => {
      message.success(t('common:message.saved'));
      onSaved();
      onClose();
    },
    onError: (err) => message.error(describeError(t, err)),
  });

  return (
    <Modal
      open={node !== null}
      title={node ? t('admin:org.setManagerFor', { name: node.name }) : ''}
      onCancel={onClose}
      onOk={() => save.mutate()}
      confirmLoading={save.isPending}
      destroyOnHidden
      afterOpenChange={(open) => open && setManagerId(node?.managerId ?? null)}
    >
      <Space direction="vertical" style={{ width: '100%' }}>
        <Select
          allowClear
          showSearch
          optionFilterProp="label"
          style={{ width: '100%' }}
          placeholder={t('admin:org.noManager')}
          value={managerId ?? undefined}
          onChange={(v) => setManagerId(v ?? null)}
          options={(users.data?.items ?? []).map((u) => ({ value: u.id, label: u.name }))}
        />
        {node && node.referencedByPathCount > 0 && (
          <Typography.Text type="secondary" style={{ fontSize: 'var(--t-record)' }}>
            {t('admin:org.referencedWarning', { count: node.referencedByPathCount })}
          </Typography.Text>
        )}
      </Space>
    </Modal>
  );
}
