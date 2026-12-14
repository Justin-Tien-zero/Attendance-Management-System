import { GlobalOutlined } from '@ant-design/icons';
import { SUPPORTED_LOCALES, type Locale } from '@ams/shared';
import { Select } from 'antd';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../auth/AuthContext';

/** 語系切換器。所有頁面（含登入頁）都放在固定位置。 */
export function LanguageSwitcher({ compact = false }: { compact?: boolean }) {
  const { t, i18n } = useTranslation();
  const { setLocale } = useAuth();

  return (
    <Select<Locale>
      size={compact ? 'small' : 'middle'}
      value={i18n.language as Locale}
      onChange={(value) => void setLocale(value)}
      suffixIcon={<GlobalOutlined />}
      // 書邊底部與登出並排：固定最小寬度會把較長的登出文字（日文「ログアウト」）擠到換行，
      // 改為分得剩餘寬度
      style={compact ? { flex: '1 1 auto', minWidth: 0 } : { minWidth: 130 }}
      options={SUPPORTED_LOCALES.map((l) => ({ value: l, label: t('common:locale.' + l) }))}
      aria-label={t('common:field.locale')}
    />
  );
}
