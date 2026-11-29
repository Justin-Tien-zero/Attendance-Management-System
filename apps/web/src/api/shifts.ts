import type {
  AssignShiftsInput,
  AssignShiftsResult,
  CreateShiftTransitionRuleInput,
  ShiftEditableDepartment,
  ShiftEditorDepartmentsResponse,
  ShiftRosterQuery,
  ShiftRosterResponse,
  ShiftTransitionRuleDetail,
} from '@ams/shared';
import { api } from './client';

/** 逐日調班、排班表、調班權限與換班銜接限制。 */
export const shiftsApi = {
  /** 目前使用者可排班的部門 */
  editableDepartments: () =>
    api
      .get<{ items: ShiftEditableDepartment[] }>('/api/shifts/editable-departments')
      .then((r) => r.data.items),
  roster: (q: ShiftRosterQuery) =>
    api.get<ShiftRosterResponse>('/api/shifts/roster', { params: q }).then((r) => r.data),
  assign: (input: AssignShiftsInput) =>
    api.put<AssignShiftsResult>('/api/shifts/assignments', input).then((r) => r.data),

  // --- 管理者 ---
  editorDepartments: (userId: string) =>
    api
      .get<ShiftEditorDepartmentsResponse>(`/api/shifts/editor-departments/${userId}`)
      .then((r) => r.data.departmentIds),
  setEditorDepartments: (userId: string, departmentIds: string[]) =>
    api
      .put<ShiftEditorDepartmentsResponse>(`/api/shifts/editor-departments/${userId}`, {
        departmentIds,
      })
      .then((r) => r.data.departmentIds),
  transitionRules: () =>
    api
      .get<{ items: ShiftTransitionRuleDetail[] }>('/api/shifts/transition-rules')
      .then((r) => r.data.items),
  createTransitionRule: (input: CreateShiftTransitionRuleInput) =>
    api
      .post<{ rule: ShiftTransitionRuleDetail }>('/api/shifts/transition-rules', input)
      .then((r) => r.data.rule),
  removeTransitionRule: (id: string) => api.delete(`/api/shifts/transition-rules/${id}`),
};
