import type {
  AuthenticatedUser,
  ChangePasswordInput,
  ForgotPasswordInput,
  LoginInput,
  ResetPasswordInput,
} from '@ams/shared';
import { api } from './client';

export const authApi = {
  login: (input: LoginInput) =>
    api.post<{ user: AuthenticatedUser }>('/api/auth/login', input).then((r) => r.data.user),
  me: () => api.get<{ user: AuthenticatedUser }>('/api/auth/me').then((r) => r.data.user),
  logout: () => api.post('/api/auth/logout'),
  changePassword: (input: ChangePasswordInput) =>
    api
      .post<{ user: AuthenticatedUser }>('/api/auth/change-password', input)
      .then((r) => r.data.user),
  forgotPassword: (input: ForgotPasswordInput) => api.post('/api/auth/forgot-password', input),
  resetPassword: (input: ResetPasswordInput) => api.post('/api/auth/reset-password', input),
  updateLocale: (locale: string) => api.patch('/api/users/me/locale', { locale }),
};
