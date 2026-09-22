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
      style={{ minWidth: 130 }}
      options={SUPPORTED_LOCALES.map((l) => ({ value: l, label: t('common:locale.' + l) }))}
      aria-label={t('common:field.locale')}
    />
  );
}
