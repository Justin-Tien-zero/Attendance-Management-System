import type {
  ApprovalPathDetail,
  CreateDepartmentInput,
  DepartmentNode,
  UpdateDepartmentInput,
} from '@ams/shared';
import { api } from './client';

export const departmentsApi = {
  tree: (includeInactive = false) =>
    api
      .get<{ items: DepartmentNode[] }>('/api/departments', { params: { includeInactive } })
      .then((r) => r.data.items),
  create: (input: CreateDepartmentInput) => api.post('/api/departments', input),
  update: (id: string, input: UpdateDepartmentInput) => api.patch('/api/departments/' + id, input),
  remove: (id: string) => api.delete('/api/departments/' + id),

  // 路徑整條取代，因此是 PUT：送出什麼就是什麼，空陣列即清除
  approvalPath: (id: string) =>
    api.get<ApprovalPathDetail>('/api/departments/' + id + '/approval-path').then((r) => r.data),
  setApprovalPath: (id: string, departmentIds: string[]) =>
    api
      .put<ApprovalPathDetail>('/api/departments/' + id + '/approval-path', { departmentIds })
      .then((r) => r.data),
};

/** 員工的客製化簽核路徑。完全取代其部門路徑，不是增減關卡。 */
export const userApprovalPathApi = {
  get: (userId: string) =>
    api.get<ApprovalPathDetail>('/api/users/' + userId + '/approval-path').then((r) => r.data),
  set: (userId: string, departmentIds: string[]) =>
    api
      .put<ApprovalPathDetail>('/api/users/' + userId + '/approval-path', { departmentIds })
      .then((r) => r.data),
};

/** 把部門樹攤平成選單選項（含縮排）。 */
export function flattenDepartments(
  nodes: DepartmentNode[],
  depth = 0,
): { value: string; label: string; node: DepartmentNode }[] {
  return nodes.flatMap((n) => [
    { value: n.id, label: '\u00a0\u00a0'.repeat(depth) + n.name, node: n },
    ...flattenDepartments(n.children, depth + 1),
  ]);
}
