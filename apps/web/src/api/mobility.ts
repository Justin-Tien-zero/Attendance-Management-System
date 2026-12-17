import type {
  AddMobilityMemberInput,
  CreateMobilityCaseInput,
  CreateMobilityEventInput,
  MobilityAssignableUser,
  MobilityCaseDetail,
  MobilityCaseListQuery,
  MobilityCaseSummary,
  MobilityCoordinatorGrant,
  MobilityCountry,
  MobilityEvent,
  MobilityMember,
  MobilityPlaybookSummary,
  MobilityPlaybookVersionDetail,
  MobilityTaskActionInput,
  UpdateMobilityCaseInput,
  UpdateMobilityEventInput,
} from '@ams/shared';
import { api } from './client';

/** 外派：手冊、案件、待辦、證明文件與承辦權限。 */
export const mobilityApi = {
  // --- 手冊 ---
  playbooks: () =>
    api
      .get<{ items: MobilityPlaybookSummary[] }>('/api/mobility/playbooks')
      .then((r) => r.data.items),
  playbookVersion: (playbookId: string, versionId: string) =>
    api
      .get<{
        version: MobilityPlaybookVersionDetail;
      }>(`/api/mobility/playbooks/${playbookId}/versions/${versionId}`)
      .then((r) => r.data.version),

  // --- 案件 ---
  assignableUsers: () =>
    api
      .get<{ items: MobilityAssignableUser[] }>('/api/mobility/assignable-users')
      .then((r) => r.data.items),
  cases: (q: MobilityCaseListQuery) =>
    api
      .get<{ items: MobilityCaseSummary[] }>('/api/mobility/cases', { params: q })
      .then((r) => r.data.items),
  caseDetail: (id: string) =>
    api.get<{ case: MobilityCaseDetail }>(`/api/mobility/cases/${id}`).then((r) => r.data.case),
  createCase: (input: CreateMobilityCaseInput) =>
    api.post<{ case: MobilityCaseDetail }>('/api/mobility/cases', input).then((r) => r.data.case),
  updateCase: (id: string, input: UpdateMobilityCaseInput) =>
    api
      .patch<{ case: MobilityCaseDetail }>(`/api/mobility/cases/${id}`, input)
      .then((r) => r.data.case),
  addMember: (caseId: string, input: AddMobilityMemberInput) =>
    api
      .post<{ member: MobilityMember }>(`/api/mobility/cases/${caseId}/members`, input)
      .then((r) => r.data.member),
  createEvent: (caseId: string, input: CreateMobilityEventInput) =>
    api
      .post<{ event: MobilityEvent }>(`/api/mobility/cases/${caseId}/events`, input)
      .then((r) => r.data.event),
  updateEvent: (caseId: string, eventId: string, input: UpdateMobilityEventInput) =>
    api.patch(`/api/mobility/cases/${caseId}/events/${eventId}`, input),

  // --- 待辦與證明文件 ---
  taskAction: (taskId: string, input: MobilityTaskActionInput) =>
    api.post(`/api/mobility/tasks/${taskId}/actions`, input),
  uploadEvidence: (taskId: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return api.post(`/api/mobility/tasks/${taskId}/evidence`, form);
  },
  /** 憑證在 cookie 裡，直接連結即可；權限由伺服端逐次檢查（與假單附件相同） */
  evidenceUrl: (id: string) => (api.defaults.baseURL ?? '') + '/api/mobility/evidence/' + id,

  // --- 承辦權限（管理者） ---
  coordinators: () =>
    api
      .get<{ items: MobilityCoordinatorGrant[] }>('/api/mobility/coordinators')
      .then((r) => r.data.items),
  grantCoordinator: (userId: string, country: MobilityCountry) =>
    api.put(`/api/mobility/coordinators/${userId}/${country}`),
  revokeCoordinator: (userId: string, country: MobilityCountry) =>
    api.delete(`/api/mobility/coordinators/${userId}/${country}`),
};
