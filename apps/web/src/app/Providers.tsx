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

/**
 * 把值更簿的世界餵進 Ant Design。
 *
 * 核心動線已脫離 AntD 自行實作，但管理後台的 9 頁仍在 AntD 上。若只改核心頁，
 * 兩邊會像兩個產品。這組 token 讓沒被改寫的頁面也換上帳冊的紙、墨與劃線：
 * 圓角歸零、陰影拿掉、分隔線改用帳冊線、主色改為墨色。
 * 數值與 styles/ledger.css 的自訂屬性必須一致，改色時兩邊要一起動。
 */
const LEDGER_THEME = {
  token: {
    colorPrimary: '#1d2b3a',
    colorInfo: '#1d2b3a',
    colorError: '#b02f24',
    colorWarning: '#9a7b3f',
    colorSuccess: '#1d2b3a',

    colorBgBase: '#e8e6e0',
    colorBgContainer: '#e8e6e0',
    colorBgElevated: '#e8e6e0',
    colorBgLayout: '#e8e6e0',

    colorTextBase: '#1d2b3a',
    colorTextSecondary: '#5a6473',
    colorTextTertiary: '#5a6473',
    colorBorder: '#c3bfb5',
    colorBorderSecondary: '#c3bfb5',

    // 必須與 styles/ledger.css 的 --face 完全一致。留下系統字備援等於讓
    // 沒改寫的管理後台仍落回平台預設字，那是自有世界不該用的顯示字
    fontFamily: "'Archivo', 'Noto Sans TC', sans-serif",
    fontSize: 15,

    // 這個世界沒有圓角，也沒有陰影
    borderRadius: 0,
    borderRadiusLG: 0,
    borderRadiusSM: 0,
    borderRadiusXS: 0,
    boxShadow: 'none',
    boxShadowSecondary: 'none',
    wireframe: false,
  },
  components: {
    // 表格是帳冊的主體：靠劃線分隔，不用底色塊
    Table: {
      headerBg: '#dedbd3',
      headerColor: '#5a6473',
      headerSplitColor: '#c3bfb5',
      rowHoverBg: '#dedbd3',
      borderColor: '#c3bfb5',
    },
    Card: { headerBg: 'transparent' },
    Layout: { bodyBg: '#e8e6e0', headerBg: '#17202e', siderBg: '#17202e' },
    Tabs: { itemSelectedColor: '#1d2b3a', inkBarColor: '#1d2b3a' },
    Button: { primaryShadow: 'none', defaultShadow: 'none', dangerShadow: 'none' },
    // 提示訊息的底色走 token 而非 CSS 覆蓋：它的預設底色來自 colorBgElevated，
    // 而那個 token 已被設為帳冊紙色，用 CSS 硬蓋會變成同色的隱形方塊
    Message: { contentBg: '#1d2b3a' },
  },
};

export function Providers({ children }: { children: ReactNode }) {
  const { i18n } = useTranslation();
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { retry: 1, staleTime: 30_000, refetchOnWindowFocus: false } },
      }),
  );

  return (
    <ConfigProvider locale={i18n.language === 'en' ? enUS : zhTW} theme={LEDGER_THEME}>
      <AntApp>
        <QueryClientProvider client={queryClient}>
          <AuthProvider>{children}</AuthProvider>
        </QueryClientProvider>
      </AntApp>
    </ConfigProvider>
  );
}
