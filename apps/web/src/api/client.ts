import { ErrorCode } from '@ams/shared';
import axios, { type AxiosError, type AxiosRequestConfig } from 'axios';
import { extractApiError } from '../lib/errors';

/**
 * API 客戶端。
 *
 * 憑證以 httpOnly cookie 傳遞，因此 withCredentials 必開。
 * 存取憑證過期（401 unauthenticated）時自動呼叫續期端點並重送原請求；
 * 續期本身失敗才視為需要重新登入。並行的多個 401 共用同一次續期。
 */

export const api = axios.create({
  baseURL: (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? '',
  withCredentials: true,
  timeout: 30_000,
});

/** 續期失敗時的回呼（導向登入頁），由應用層註冊。 */
let onSessionLost: (() => void) | null = null;
export function setSessionLostHandler(handler: () => void): void {
  onSessionLost = handler;
}

let refreshing: Promise<boolean> | null = null;

async function tryRefresh(): Promise<boolean> {
  if (!refreshing) {
    refreshing = axios
      .post('/api/auth/refresh', null, { baseURL: api.defaults.baseURL, withCredentials: true })
      .then(() => true)
      .catch(() => false)
      .finally(() => {
        refreshing = null;
      });
  }
  return refreshing;
}

const NO_RETRY_PATHS = ['/api/auth/login', '/api/auth/refresh', '/api/auth/logout'];

api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const config = error.config as (AxiosRequestConfig & { _retried?: boolean }) | undefined;
    const apiError = extractApiError(error);
    const url = config?.url ?? '';

    const shouldRefresh =
      apiError?.code === ErrorCode.UNAUTHENTICATED &&
      config &&
      !config._retried &&
      !NO_RETRY_PATHS.some((p) => url.includes(p));

    if (!shouldRefresh) return Promise.reject(error);

    const ok = await tryRefresh();
    if (!ok) {
      onSessionLost?.();
      return Promise.reject(error);
    }
    config._retried = true;
    return api.request(config);
  },
);
