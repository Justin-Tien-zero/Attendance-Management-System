import { FALLBACK_LOCALE, type Locale } from '@ams/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App as AntApp, ConfigProvider } from 'antd';
import type { Locale as AntdLocale } from 'antd/es/locale';
import enUS from 'antd/locale/en_US';
import jaJP from 'antd/locale/ja_JP';
import zhTW from 'antd/locale/zh_TW';
import { useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { AuthProvider } from '../auth/AuthContext';
import { isSupportedLocale } from '../i18n/detect';
import { FONT_STACK } from '../i18n/fonts';

const ANTD_LOCALE: Record<Locale, AntdLocale> = { 'zh-TW': zhTW, en: enUS, ja: jaJP };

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

    // fontFamily 不在這裡：它隨語系切換，由 Providers 依 FONT_STACK 注入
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

  const locale: Locale = isSupportedLocale(i18n.language) ? i18n.language : FALLBACK_LOCALE;
  // 字型堆疊必須與 styles/ledger.css 依 :lang() 選出的 --face 完全一致。
  // 留下系統字備援等於讓沒改寫的管理後台落回平台預設字，那是自有世界不該用的顯示字
  const theme = useMemo(
    () => ({ ...LEDGER_THEME, token: { ...LEDGER_THEME.token, fontFamily: FONT_STACK[locale] } }),
    [locale],
  );

  // 兩個漢字的按鈕自動插入空白（「確 定」）是中文排版慣例，日文不這樣排（「送信」而非「送 信」）
  const button = useMemo(() => ({ autoInsertSpace: locale !== 'ja' }), [locale]);

  return (
    <ConfigProvider locale={ANTD_LOCALE[locale]} theme={theme} button={button}>
      <AntApp>
        <QueryClientProvider client={queryClient}>
          <AuthProvider>{children}</AuthProvider>
        </QueryClientProvider>
      </AntApp>
    </ConfigProvider>
  );
}
