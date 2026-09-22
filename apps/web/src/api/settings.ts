import type { SystemSettingsDetail, UpdateSystemSettingsInput } from '@ams/shared';
import { api } from './client';

export const settingsApi = {
  get: () =>
    api.get<{ settings: SystemSettingsDetail }>('/api/settings').then((r) => r.data.settings),
  update: (input: UpdateSystemSettingsInput) =>
    api
      .patch<{ settings: SystemSettingsDetail }>('/api/settings', input)
      .then((r) => r.data.settings),
};

export interface MailSettingsView {
  host: string;
  port: number;
  secure: boolean;
  user: string | null;
  fromName: string;
  fromAddress: string;
  defaultLocale: string;
}

export const mailSettingsApi = {
  get: () => api.get<{ mail: MailSettingsView }>('/api/settings/mail').then((r) => r.data.mail),
};
