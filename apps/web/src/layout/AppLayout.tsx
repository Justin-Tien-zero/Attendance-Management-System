import { Role } from '@ams/shared';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { approvalsApi } from '../api/approvals';
import { canUseMobility } from '../app/guards';
import { useAuth } from '../auth/AuthContext';
import { Icon, type IconName } from '../components/ledger';
import { LanguageSwitcher } from './LanguageSwitcher';

/**
 * 全域版面：左緣的書邊標籤（導覽）、語系切換、待簽件數、登出。
 *
 * 這本簿子的裝訂是深色油布，內頁是帳冊紙。導覽是書邊而非頂部橫條，
 * 因此內容區從視窗頂端就開始，現場終端上不浪費任何一列給裝飾。
 * 管理者專屬的項目只在 role 為 admin 時出現。
 */

interface NavItem {
  to: string;
  icon: IconName;
  label: string;
  badge?: number;
}

export function AppLayout() {
  const { t } = useTranslation();
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [openOnNarrow, setOpenOnNarrow] = useState(false);

  const pendingCount = useQuery({
    queryKey: ['approvals', 'pending-count'],
    queryFn: approvalsApi.pendingCount,
    refetchInterval: 60_000,
    enabled: !!user,
  });

  const { main, admin } = useMemo(() => {
    const main: NavItem[] = [
      { to: '/', icon: 'watch', label: t('nav.dashboard') },
      { to: '/attendance', icon: 'ledger', label: t('nav.attendance') },
      { to: '/my-shifts', icon: 'leave', label: t('nav.myShifts') },
      { to: '/missing-punches', icon: 'punch', label: t('nav.missingPunches') },
      { to: '/leaves', icon: 'leave', label: t('nav.leaves') },
      { to: '/overtimes', icon: 'overtime', label: t('nav.overtimes') },
      { to: '/approvals', icon: 'sign', label: t('nav.approvals'), badge: pendingCount.data ?? 0 },
      { to: '/deputies', icon: 'deputy', label: t('nav.deputies') },
      { to: '/reports', icon: 'report', label: t('nav.reports') },
      { to: '/handbook', icon: 'ask', label: t('nav.handbook') },
    ];

    // 「主管」不是角色而是由下屬關係推導，因此看 isManager 而非 role
    if (user?.role === Role.ADMIN || user?.isManager) {
      main.push({ to: '/hr-dashboard', icon: 'gauge', label: t('nav.hrDashboard') });
    }
    // 調班權限由管理者依部門授予，與主管身分無關
    if (user?.role === Role.ADMIN || user?.canAssignShifts) {
      main.push({ to: '/shift-roster', icon: 'ledger', label: t('nav.shiftRoster') });
    }
    // 外派承辦權限依國家授予，獨立於管理鏈：主管不會因為下屬外派就看得到
    if (canUseMobility(user)) {
      main.push(
        { to: '/mobility/cases', icon: 'arrow', label: t('nav.mobilityCases') },
        { to: '/mobility/playbooks', icon: 'ledger', label: t('nav.mobilityPlaybooks') },
      );
    }

    const admin: NavItem[] =
      user?.role === Role.ADMIN
        ? [
            { to: '/admin/users', icon: 'admin', label: t('nav.users') },
            { to: '/admin/departments', icon: 'admin', label: t('nav.departments') },
            { to: '/admin/schedules', icon: 'admin', label: t('nav.schedules') },
            { to: '/admin/holidays', icon: 'admin', label: t('nav.holidays') },
            { to: '/admin/leave-types', icon: 'admin', label: t('nav.leaveTypes') },
            { to: '/admin/approval-rules', icon: 'admin', label: t('nav.approvalRules') },
            { to: '/admin/balances', icon: 'admin', label: t('nav.balances') },
            { to: '/admin/settings', icon: 'admin', label: t('nav.settings') },
            { to: '/admin/email-logs', icon: 'admin', label: t('nav.emailLogs') },
            {
              to: '/admin/mobility-coordinators',
              icon: 'admin',
              label: t('nav.mobilityCoordinators'),
            },
          ]
        : [];

    return { main, admin };
  }, [t, user, pendingCount.data]);

  const current = '/' + location.pathname.split('/').filter(Boolean).slice(0, 2).join('/');

  return (
    <div className="wb-shell">
      <button
        type="button"
        className="wb-spine-toggle"
        onClick={() => setOpenOnNarrow((v) => !v)}
        aria-expanded={openOnNarrow}
      >
        <Icon name="ledger" />
        {t('app.shortName')}
      </button>

      <nav className="wb-spine wb-deck" data-open={openOnNarrow ? 'true' : undefined}>
        <div className="wb-spine-mast">{t('app.shortName')}</div>

        <ul className="wb-spine-list">
          {main.map((item) => (
            <SpineLink
              key={item.to}
              item={item}
              active={current === item.to}
              onNavigate={() => setOpenOnNarrow(false)}
            />
          ))}
        </ul>

        {admin.length > 0 && (
          <>
            <div className="wb-colhead wb-spine-section">{t('nav.admin')}</div>
            <ul className="wb-spine-list">
              {admin.map((item) => (
                <SpineLink
                  key={item.to}
                  item={item}
                  active={current === item.to}
                  onNavigate={() => setOpenOnNarrow(false)}
                  dense
                />
              ))}
            </ul>
          </>
        )}

        <div className="wb-spine-foot">
          <Link to="/profile" className="wb-spine-link" onClick={() => setOpenOnNarrow(false)}>
            <span className="wb-spine-label">{user?.name}</span>
          </Link>
          <div className="wb-spine-tools">
            <LanguageSwitcher compact />
            <button
              type="button"
              className="wb-spine-logout"
              onClick={() => {
                void logout().then(() => navigate('/login'));
              }}
            >
              {t('nav.logout')}
            </button>
          </div>
        </div>
      </nav>

      <main className="wb-page">
        <Outlet />
      </main>
    </div>
  );
}

function SpineLink({
  item,
  active,
  onNavigate,
  dense,
}: {
  item: NavItem;
  active: boolean;
  onNavigate: () => void;
  dense?: boolean;
}) {
  return (
    <li>
      <Link
        to={item.to}
        className="wb-spine-link"
        data-active={active ? 'true' : undefined}
        data-dense={dense ? 'true' : undefined}
        onClick={onNavigate}
        aria-current={active ? 'page' : undefined}
      >
        {!dense && <Icon name={item.icon} size={17} />}
        <span className="wb-spine-label">{item.label}</span>
        {item.badge ? <span className="wb-spine-badge">{item.badge}</span> : null}
      </Link>
    </li>
  );
}
