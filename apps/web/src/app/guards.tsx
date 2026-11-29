import { Role } from '@ams/shared';
import { Spin } from 'antd';
import type { ReactNode } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';

/** 需登入。強制改密碼狀態下一律導向改密碼頁。 */
export function RequireAuth() {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) return <Spin fullscreen />;
  if (!user) return <Navigate to="/login" state={{ from: location }} replace />;
  if (user.mustChangePassword && location.pathname !== '/force-change-password') {
    return <Navigate to="/force-change-password" replace />;
  }
  return <Outlet />;
}

/** 僅管理者。 */
export function RequireAdmin({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  if (user?.role !== Role.ADMIN) return <Navigate to="/" replace />;
  return <>{children}</>;
}

/**
 * 管理者或主管。
 *
 * 「主管」不是角色而是由下屬關係推導，因此看 isManager 而非 role；
 * 這是人力儀表板的可視門檻，與只擋角色的 RequireAdmin 不同。
 */
export function RequireAdminOrManager({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  if (!user || (user.role !== Role.ADMIN && !user.isManager)) return <Navigate to="/" replace />;
  return <>{children}</>;
}

/**
 * 管理者或擁有調班權限者。
 *
 * 調班權限不是角色，由管理者依部門授予，因此看 canAssignShifts。
 * 這只決定能否進入頁面；每一筆調班仍由伺服端逐一檢查。
 */
export function RequireShiftScheduler({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  if (!user || (user.role !== Role.ADMIN && !user.canAssignShifts)) {
    return <Navigate to="/" replace />;
  }
  return <>{children}</>;
}

/** 已登入者不應再看到登入頁。 */
export function RedirectIfAuthenticated() {
  const { user, loading } = useAuth();
  if (loading) return <Spin fullscreen />;
  if (user)
    return <Navigate to={user.mustChangePassword ? '/force-change-password' : '/'} replace />;
  return <Outlet />;
}
