import type { ApprovalPathDetail } from '@ams/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Modal, Select, Space, Typography } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { approvalRulesApi } from '../../api/admin';
import { departmentsApi, flattenDepartments } from '../../api/departments';
import { describeError } from '../../lib/errors';

/**
 * 簽核路徑編輯器。
 *
 * 部門路徑與員工客製化路徑的編輯語意完全相同——有序選擇部門、清空即取消設定，
 * 差別只在擁有者與清空後的回退對象。因此共用同一個元件，不複製兩份。
 */

export interface PathTarget {
  /** 對話框標題。部門與員工的措辭不同，由呼叫端決定 */
  title: string;
  /** 讀取目前路徑 */
  load: () => Promise<ApprovalPathDetail>;
  /** 整條取代；空陣列即清除 */
  save: (departmentIds: string[]) => Promise<ApprovalPathDetail>;
  /** 清空後會發生什麼——部門是回退管理鏈，員工是回復適用部門路徑 */
  emptyHint: string;
  /** 用於失效 query 的 key 前綴 */
  queryKey: unknown[];
  /** 僅部門路徑需要：用來篩出適用的規則以推算實際關卡數 */
  departmentId?: string;
}

export function ApprovalPathModal({
  target,
  onClose,
  onSaved,
}: {
  target: PathTarget | null;
  onClose: () => void;
  onSaved?: () => void;
}) {
  const { t } = useTranslation(['admin', 'common']);
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [ids, setIds] = useState<string[]>([]);

  const tree = useQuery({
    queryKey: ['departments', 'tree', true],
    queryFn: () => departmentsApi.tree(true),
    enabled: target !== null,
  });
  const options = flattenDepartments(tree.data ?? []).map((o) => ({
    value: o.value,
    label: o.label,
  }));

  const path = useQuery({
    queryKey: [...(target?.queryKey ?? ['approval-path'])],
    queryFn: () => target!.load(),
    enabled: target !== null,
  });

  /*
   * 規則決定「走幾關」，路徑決定「每一關是誰」——設了 3 關不代表每張單都跑 3 關。
   * 把實際會用到的關卡數範圍說出來，避免誤以為設幾關就跑幾關。
   */
  const rules = useQuery({
    queryKey: ['approval-rules'],
    queryFn: () => approvalRulesApi.list(),
    enabled: target !== null,
  });
  const counts = (rules.data ?? [])
    .filter((r) => r.departmentId === null || r.departmentId === target?.departmentId)
    .map((r) => r.requiredSteps);
  const stepRange =
    counts.length > 0 ? { min: Math.min(...counts), max: Math.max(...counts) } : null;

  const save = useMutation({
    mutationFn: () => target!.save(ids),
    onSuccess: () => {
      message.success(t('common:message.saved'));
      void qc.invalidateQueries({ queryKey: target?.queryKey ?? [] });
      onSaved?.();
      onClose();
    },
    onError: (err) => message.error(describeError(t, err)),
  });

  return (
    <Modal
      open={target !== null}
      title={target?.title ?? ''}
      onCancel={onClose}
      onOk={() => save.mutate()}
      confirmLoading={save.isPending}
      destroyOnHidden
      afterOpenChange={(open) =>
        open && setIds((path.data?.steps ?? []).map((s) => s.approverDepartmentId))
      }
    >
      <Space direction="vertical" style={{ width: '100%' }}>
        <Typography.Text type="secondary" style={{ fontSize: 'var(--t-record)' }}>
          {t('admin:org.pathHint')}
        </Typography.Text>
        <Typography.Text type="secondary" style={{ fontSize: 'var(--t-record)' }}>
          {target?.emptyHint}
        </Typography.Text>
        {stepRange && (
          <Typography.Text style={{ fontSize: 'var(--t-record)' }}>
            {stepRange.min === stepRange.max
              ? t('admin:org.actualSteps', { count: stepRange.min })
              : t('admin:org.actualStepsRange', { min: stepRange.min, max: stepRange.max })}
          </Typography.Text>
        )}
        <Select
          mode="multiple"
          showSearch
          optionFilterProp="label"
          style={{ width: '100%' }}
          placeholder={t('admin:org.pathEmpty')}
          value={ids}
          onChange={setIds}
          options={options}
        />
        {/* 主管未設定或已停用的關卡展開時會被跳過，這裡要先說出來 */}
        {(path.data?.steps ?? [])
          .filter((s) => s.approverId === null)
          .map((s) => (
            <Typography.Text
              key={s.stepOrder}
              type="warning"
              style={{ fontSize: 'var(--t-record)' }}
            >
              {t('admin:org.stepUnusable', { name: s.approverDepartmentName })}
            </Typography.Text>
          ))}
      </Space>
    </Modal>
  );
}
