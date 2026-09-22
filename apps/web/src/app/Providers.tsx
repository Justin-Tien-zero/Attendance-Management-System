import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App as AntApp, ConfigProvider } from 'antd';
import enUS from 'antd/locale/en_US';
import zhTW from 'antd/locale/zh_TW';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { AuthProvider } from '../auth/AuthContext';

/**
 * 全域 Provider。
 *
 * Ant Design 的內建文字（日期選擇器、分頁、表單驗證）透過 ConfigProvider 的 locale
 * 隨當前語系切換；dayjs 的語系在 changeLocale 中同步。
 */
export function Providers({ children }: { children: ReactNode }) {
  const { i18n } = useTranslation();
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { retry: 1, staleTime: 30_000, refetchOnWindowFocus: false } },
      }),
  );

  return (
    <ConfigProvider
      locale={i18n.language === 'en' ? enUS : zhTW}
      theme={{ token: { colorPrimary: '#1f6feb', borderRadius: 6 } }}
    >
      <AntApp>
        <QueryClientProvider client={queryClient}>
          <AuthProvider>{children}</AuthProvider>
        </QueryClientProvider>
      </AntApp>
    </ConfigProvider>
  );
}
