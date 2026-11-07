import type { HandbookAnswer, HandbookAskInput, HandbookStatus } from '@ams/shared';
import { api } from './client';

export const handbookApi = {
  status: () => api.get<HandbookStatus>('/api/handbook/status').then((r) => r.data),
  ask: (input: HandbookAskInput) =>
    api.post<HandbookAnswer>('/api/handbook/ask', input).then((r) => r.data),
};
