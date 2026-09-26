import {
  AuditOutlined,
  BarChartOutlined,
  FundOutlined,
  CalendarOutlined,
  ClockCircleOutlined,
  FileSyncOutlined,
  FieldTimeOutlined,
  HomeOutlined,
  LogoutOutlined,
  SettingOutlined,
  TeamOutlined,
  UserOutlined,
  UserSwitchOutlined,
} from '@ant-design/icons';
import { Role } from '@ams/shared';
import { useQuery } from '@tanstack/react-query';
import { Badge, Layout, Menu, Space, Typography, type MenuProps } from 'antd';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { approvalsApi } from '../api/approvals';
import { useAuth } from '../auth/AuthContext';
import { LanguageSwitcher } from './LanguageSwitcher';

const { Header, Sider, Content } = Layout;

/**
 * 全域版面：側邊選單、頁首（語系切換、待簽件數、登出）。
 * 管理者專屬的選單項目只在 role 為 admin 時出現。
 */
export function AppLayout() {
  const { t } = useTranslation();
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const pendingCount = useQuery({
    queryKey: ['approvals', 'pending-count'],
    queryFn: approvalsApi.pendingCount,
    refetchInterval: 60_000,
    enabled: !!user,
  });

  const items = useMemo<MenuProps['items']>(() => {
    const base: MenuProps['items'] = [
      { key: '/', icon: <HomeOutlined />, label: <Link to="/">{t('nav.dashboard')}</Link> },
      {
        key: '/attendance',
        icon: <ClockCircleOutlined />,
        label: <Link to="/attendance">{t('nav.attendance')}</Link>,
      },
      {
        key: '/missing-punches',
        icon: <FileSyncOutlined />,
        label: <Link to="/missing-punches">{t('nav.missingPunches')}</Link>,
      },
      {
        key: '/leaves',
        icon: <CalendarOutlined />,
        label: <Link to="/leaves">{t('nav.leaves')}</Link>,
      },
      {
        key: '/overtimes',
        icon: <FieldTimeOutlined />,
        label: <Link to="/overtimes">{t('nav.overtimes')}</Link>,
      },
      {
        key: '/approvals',
        icon: <AuditOutlined />,
        label: (
          <Link to="/approvals">
            <Space>
              {t('nav.approvals')}
              <Badge count={pendingCount.data ?? 0} size="small" />
            </Space>
          </Link>
        ),
      },
      {
        key: '/deputies',
        icon: <UserSwitchOutlined />,
        label: <Link to="/deputies">{t('nav.deputies')}</Link>,
      },
      {
        key: '/reports',
        icon: <BarChartOutlined />,
        label: <Link to="/reports">{t('nav.reports')}</Link>,
      },
    ];

    // 「主管」不是角色而是由下屬關係推導，因此看 isManager 而非 role
    if (user?.role === Role.ADMIN || user?.isManager) {
      base.push({
        key: '/hr-dashboard',
        icon: <FundOutlined />,
        label: <Link to="/hr-dashboard">{t('nav.hrDashboard')}</Link>,
      });
    }

    if (user?.role === Role.ADMIN) {
      base.push({
        key: 'admin',
        icon: <SettingOutlined />,
        label: t('nav.admin'),
        children: [
          {
            key: '/admin/users',
            icon: <TeamOutlined />,
            label: <Link to="/admin/users">{t('nav.users')}</Link>,
          },
          {
            key: '/admin/departments',
            label: <Link to="/admin/departments">{t('nav.departments')}</Link>,
          },
          {
            key: '/admin/schedules',
            label: <Link to="/admin/schedules">{t('nav.schedules')}</Link>,
          },
          { key: '/admin/holidays', label: <Link to="/admin/holidays">{t('nav.holidays')}</Link> },
          {
            key: '/admin/leave-types',
            label: <Link to="/admin/leave-types">{t('nav.leaveTypes')}</Link>,
          },
          {
            key: '/admin/approval-rules',
            label: <Link to="/admin/approval-rules">{t('nav.approvalRules')}</Link>,
          },
          { key: '/admin/balances', label: <Link to="/admin/balances">{t('nav.balances')}</Link> },
          { key: '/admin/settings', label: <Link to="/admin/settings">{t('nav.settings')}</Link> },
          {
            key: '/admin/email-logs',
            label: <Link to="/admin/email-logs">{t('nav.emailLogs')}</Link>,
          },
        ],
      });
    }
    return base;
  }, [t, user?.role, user?.isManager, pendingCount.data]);

  const selected = ['/' + location.pathname.split('/').filter(Boolean).slice(0, 2).join('/')];

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Sider breakpoint="lg" collapsedWidth={0} theme="light" width={220}>
        <div style={{ padding: 16, fontWeight: 600, fontSize: 16 }}>{t('app.shortName')}</div>
        <Menu mode="inline" items={items} selectedKeys={selected} defaultOpenKeys={['admin']} />
      </Sider>
      <Layout>
        <Header
          style={{
            background: '#fff',
            padding: '0 24px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <Typography.Text strong>{t('app.name')}</Typography.Text>
          <Space size="middle">
            <LanguageSwitcher compact />
            <Link to="/profile">
              <Space>
                <UserOutlined />
                {user?.name}
              </Space>
            </Link>
            <a
              onClick={() => {
                void logout().then(() => navigate('/login'));
              }}
              aria-label={t('nav.logout')}
            >
              <Space>
                <LogoutOutlined />
                {t('nav.logout')}
              </Space>
            </a>
          </Space>
        </Header>
        <Content style={{ margin: 24 }}>
          <Outlet />
        </Content>
      </Layout>
    </Layout>
  );
}
