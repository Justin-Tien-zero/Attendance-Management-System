import { Card, Layout, Space, Typography } from 'antd';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { LanguageSwitcher } from './LanguageSwitcher';

/** 未登入頁面（登入、忘記密碼）的外框。語系切換器同樣固定於右上。 */
export function AuthShell({ title, children }: { title: string; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <Layout style={{ minHeight: '100vh', background: '#f5f6f8' }}>
      <div style={{ display: 'flex', justifyContent: 'flex-end', padding: 16 }}>
        <LanguageSwitcher />
      </div>
      <div style={{ display: 'flex', justifyContent: 'center', padding: '24px 16px' }}>
        <Card style={{ width: '100%', maxWidth: 420 }}>
          <Space direction="vertical" size="large" style={{ width: '100%' }}>
            <div>
              <Typography.Text type="secondary">{t('app.name')}</Typography.Text>
              <Typography.Title level={3} style={{ margin: '4px 0 0' }}>
                {title}
              </Typography.Title>
            </div>
            {children}
          </Space>
        </Card>
      </div>
    </Layout>
  );
}
