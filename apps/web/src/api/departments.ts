import type { CreateDepartmentInput, DepartmentNode, UpdateDepartmentInput } from '@ams/shared';
import { api } from './client';

export const departmentsApi = {
  tree: (includeInactive = false) =>
    api
      .get<{ items: DepartmentNode[] }>('/api/departments', { params: { includeInactive } })
      .then((r) => r.data.items),
  create: (input: CreateDepartmentInput) => api.post('/api/departments', input),
  update: (id: string, input: UpdateDepartmentInput) => api.patch('/api/departments/' + id, input),
  remove: (id: string) => api.delete('/api/departments/' + id),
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
