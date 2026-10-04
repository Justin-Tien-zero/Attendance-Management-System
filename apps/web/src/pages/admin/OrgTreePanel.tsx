import type { DepartmentNode } from '@ams/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Modal, Select, Space, Typography } from 'antd';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { departmentsApi } from '../../api/departments';
import { usersApi } from '../../api/users';
import { describeError } from '../../lib/errors';
import { ApprovalPathModal } from './ApprovalPathModal';

/**
 * 組織剖面圖。
 *
 * 層級是帶刻度的水平帶，不是縮排——縮排把「第五層」表達成一段空白，而空白無法比較。
 * 左緣是深度標尺，右側每一層一道貫穿全寬的線，部門落在自己的層上、依其父分叢。
 *
 * 只畫在職部門。停用的單位在這張圖上不存在（要處理它們請切到清單模式），
 * 否則剖面的輪廓會被已經不運作的單位撐胖，盤點就失真了。
 *
 * 與清單模式共用同一組 API——搬移就是「修改上層」，因此環路檢查只有伺服端那一份。
 * 前端在拖曳時先擋掉明顯非法的目標只是為了手感，不是防線：伺服端拒絕時圖會還原。
 */

interface Props {
  /** 清單模式的編輯表單，圖上的「編輯」沿用同一個，兩種模式不會各自長出一套 */
  onEdit: (node: DepartmentNode | null) => void;
}

/**
 * 版面常數。節點寬度固定，因此整張圖的寬度直接反映最寬那一層的實際寬度。
 * NODE_H 必須與 ledger.css 的 --org-node-h 一致——接線的起點由它算出來，
 * 兩邊各寫一個值，線就會從節點中間長出來。
 */
const NODE_W = 188;
const NODE_H = 84;
const GAP_X = 20;
/** 同父的孩子黏成一叢，叢與叢之間多留這麼多，分群才看得出來 */
const GROUP_GAP = 28;
const LEVEL_H = 156;
const PAD_TOP = 30;
/** 層線畫在該層節點上緣之上這麼多，接線的橫段也走這條線 */
const RULE_OFFSET = 14;

interface Placed {
  node: DepartmentNode;
  depth: number;
  x: number;
  y: number;
  parentId: string | null;
}

/**
 * 以葉節點為基準配位：葉節點依序佔格，父節點取其子的中點。
 *
 * 這讓同一父親的孩子必然相鄰，而父親必然壓在這一叢的正上方——
 * 「哪一叢是誰的」不必靠讀線，看位置就知道。
 */
function layout(roots: DepartmentNode[]): { placed: Placed[]; width: number; depth: number } {
  const placed: Placed[] = [];
  let cursor = 0;
  let maxDepth = 0;

  const walk = (node: DepartmentNode, depth: number, parentId: string | null): number => {
    maxDepth = Math.max(maxDepth, depth);
    let x: number;
    if (node.children.length === 0) {
      x = cursor;
      cursor += NODE_W + GAP_X;
    } else {
      // 叢距加在一叢開始之前；叢內的兄弟維持一般間距，
      // 這樣「黏在一起的是同一個父親的孩子」才看得出來
      if (cursor > 0) cursor += GROUP_GAP;
      const xs = node.children.map((child) => walk(child, depth + 1, node.id));
      x = (xs[0] + xs[xs.length - 1]) / 2;
    }
    placed.push({ node, depth, x, y: PAD_TOP + depth * LEVEL_H, parentId });
    return x;
  };

  roots.forEach((root) => walk(root, 0, null));

  return { placed, width: Math.max(cursor - GAP_X, NODE_W), depth: maxDepth };
}

export function OrgTreePanel({ onEdit }: Props) {
  const { t } = useTranslation(['admin', 'common']);
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [managerFor, setManagerFor] = useState<DepartmentNode | null>(null);
  const [pathFor, setPathFor] = useState<DepartmentNode | null>(null);
  /** 游標所在的部門。它到根的整條指揮鏈轉為實墨，其餘降為 25% */
  const [traced, setTraced] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropId, setDropId] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);

  // 只取在職部門：停用的單位不該出現在盤點用的剖面上
  const q = useQuery({
    queryKey: ['departments', 'tree', false],
    queryFn: () => departmentsApi.tree(false),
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

  const { placed, width, depth } = useMemo(() => layout(q.data ?? []), [q.data]);
  const byId = useMemo(() => new Map(placed.map((p) => [p.node.id, p])), [placed]);

  /** 游標所在節點到根的整條鏈 */
  const lit = useMemo(() => {
    const out = new Set<string>();
    let cur = traced;
    while (cur) {
      out.add(cur);
      cur = byId.get(cur)?.parentId ?? null;
    }
    return out;
  }, [traced, byId]);

  /** 子孫集合。拖曳時用來先擋掉把父部門放進自己底下的操作 */
  const descendantsOf = (id: string): Set<string> => {
    const out = new Set<string>();
    const walk = (n: DepartmentNode) => {
      out.add(n.id);
      n.children.forEach(walk);
    };
    const node = byId.get(id)?.node;
    if (node) walk(node);
    return out;
  };

  const canDrop = (targetId: string): boolean => {
    if (!dragId || targetId === dragId) return false;
    if (descendantsOf(dragId).has(targetId)) return false;
    return (byId.get(dragId)?.parentId ?? null) !== targetId;
  };

  /*
   * 根節點壓在整個子樹的中點，所以內容比容器寬時它會落在畫面外——
   * 盤點卻是從根開始讀的。初次載入把根捲進視野，之後不再干涉使用者的捲動。
   */
  const rootX = placed.find((x) => x.parentId === null)?.x;
  useEffect(() => {
    const el = scroller.current;
    if (!el || rootX === undefined) return;
    el.scrollLeft = Math.max(0, rootX + NODE_W / 2 - el.clientWidth / 2);
  }, [rootX]);

  const height = PAD_TOP * 2 + depth * LEVEL_H + NODE_H;
  const levels = Array.from({ length: depth + 1 }, (_, d) => d);

  if (q.isLoading) return null;
  if (placed.length === 0)
    return <Typography.Text type="secondary">{t('common:message.empty')}</Typography.Text>;

  return (
    <>
      <p className="wb-org-hint">{t('admin:org.dragHint')}</p>

      <div className="wb-org" data-tracing={traced ? 'true' : undefined}>
        {/* 深度標尺。層級是可以比較的刻度，不是一段縮排的空白 */}
        <div className="wb-org-scale" style={{ blockSize: height }}>
          {levels.map((d) => (
            <span
              key={d}
              className="wb-org-tick"
              style={{ insetBlockStart: PAD_TOP + d * LEVEL_H }}
            >
              {t('admin:org.level', { n: d + 1 })}
            </span>
          ))}
        </div>

        <div className="wb-org-scroll" ref={scroller}>
          <div className="wb-org-field" style={{ inlineSize: width, blockSize: height }}>
            {/* 每一層一道貫穿全寬的線；第一層最重 */}
            {levels.map((d) => (
              <span
                key={d}
                className="wb-org-rule"
                data-first={d === 0 ? 'true' : undefined}
                style={{ insetBlockStart: PAD_TOP + d * LEVEL_H - RULE_OFFSET }}
              />
            ))}

            <svg className="wb-org-wires" width={width} height={height} aria-hidden="true">
              {placed
                .filter((p) => p.parentId !== null)
                .map((p) => {
                  const parent = byId.get(p.parentId as string);
                  if (!parent) return null;
                  const x1 = parent.x + NODE_W / 2;
                  const y1 = parent.y + NODE_H;
                  const x2 = p.x + NODE_W / 2;
                  // 橫向那一段就走在該層的線上。兩條平行的橫線會互相冒充，
                  // 疊在一起之後「層」與「接線」是同一道墨，追鏈時整段一起亮
                  const bus = p.y - RULE_OFFSET;
                  return (
                    <path
                      key={p.node.id}
                      className="wb-org-wire"
                      d={`M ${x1} ${y1} V ${bus} H ${x2} V ${p.y}`}
                      data-lit={lit.has(p.node.id) && lit.has(parent.node.id) ? 'true' : undefined}
                    />
                  );
                })}
            </svg>

            {placed.map((p) => (
              <div
                key={p.node.id}
                className="wb-org-node"
                style={{ insetInlineStart: p.x, insetBlockStart: p.y, inlineSize: NODE_W }}
                data-lit={lit.has(p.node.id) ? 'true' : undefined}
                data-dragging={dragId === p.node.id ? 'true' : undefined}
                data-drop={dropId === p.node.id ? 'true' : undefined}
                draggable
                onDragStart={() => setDragId(p.node.id)}
                onDragEnd={() => {
                  setDragId(null);
                  setDropId(null);
                }}
                onDragOver={(e) => {
                  if (!canDrop(p.node.id)) return;
                  e.preventDefault();
                  setDropId(p.node.id);
                }}
                onDragLeave={() => setDropId((cur) => (cur === p.node.id ? null : cur))}
                onDrop={(e) => {
                  e.preventDefault();
                  if (!dragId || !canDrop(p.node.id)) return;
                  move.mutate({ id: dragId, parentId: p.node.id });
                  setDragId(null);
                  setDropId(null);
                }}
                onMouseEnter={() => setTraced(p.node.id)}
                onMouseLeave={() => setTraced((cur) => (cur === p.node.id ? null : cur))}
                // 焦點會從節點內的按鈕冒泡上來，鍵盤使用者因此也追得到鏈
                onFocus={() => setTraced(p.node.id)}
                onBlur={() => setTraced((cur) => (cur === p.node.id ? null : cur))}
                // 觸控沒有 hover：點一下節點本身即鎖定／解除該條鏈
                onClick={() => setTraced((cur) => (cur === p.node.id ? null : p.node.id))}
              >
                <span className="wb-org-name" title={p.node.name}>
                  {p.node.name}
                </span>
                <span className="wb-org-count">
                  {t('admin:departments.members', { count: p.node.memberCount })}
                </span>
                {p.node.managerName ? (
                  <span className="wb-org-mgr">{p.node.managerName}</span>
                ) : (
                  // 缺主管不是錯誤，是還沒填：畫一道待簽的空線，不印警示色
                  <span className="wb-org-mgr" data-vacant="true">
                    {t('admin:org.vacant')}
                  </span>
                )}

                <span className="wb-org-acts">
                  <button type="button" className="wb-linkbtn" onClick={() => onEdit(p.node)}>
                    <span>{t('common:action.edit')}</span>
                  </button>
                  <button
                    type="button"
                    className="wb-linkbtn"
                    onClick={() => setManagerFor(p.node)}
                  >
                    <span>{t('admin:org.setManager')}</span>
                  </button>
                  <button type="button" className="wb-linkbtn" onClick={() => setPathFor(p.node)}>
                    <span>{t('admin:org.setPath')}</span>
                  </button>
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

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
