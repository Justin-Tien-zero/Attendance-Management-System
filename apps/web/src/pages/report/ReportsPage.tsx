import { Role } from '@ams/shared';
import { Tabs } from 'antd';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../../auth/AuthContext';
import { AnomaliesPage } from './AnomaliesPage';
import { BalanceOverviewPage } from './BalanceOverviewPage';
import { DepartmentReportPage } from './DepartmentReportPage';
import { MonthlyReportPage } from './MonthlyReportPage';

/** 報表入口。一般使用者只看得到個人月報；主管與管理者另有部門報表與異常清單，額度總覽限管理者。 */
export function ReportsPage() {
  const { t } = useTranslation('report');
  const { user } = useAuth();
  const navigate = useNavigate();
  const { tab = 'monthly' } = useParams();
  const isAdmin = user?.role === Role.ADMIN;
  const canViewTeam = isAdmin || !!user?.isManager;

  const items = [
    { key: 'monthly', label: t('monthly'), children: <MonthlyReportPage /> },
    ...(canViewTeam
      ? [
          { key: 'department', label: t('department'), children: <DepartmentReportPage /> },
          { key: 'anomalies', label: t('anomalies'), children: <AnomaliesPage /> },
        ]
      : []),
    ...(isAdmin
      ? [{ key: 'balances', label: t('balances'), children: <BalanceOverviewPage /> }]
      : []),
  ];

  return (
    <Tabs
      activeKey={tab}
      items={items}
      onChange={(k) => navigate('/reports/' + k)}
      destroyOnHidden
    />
  );
}
