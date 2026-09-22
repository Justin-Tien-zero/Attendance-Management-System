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

/** 已登入者不應再看到登入頁。 */
export function RedirectIfAuthenticated() {
  const { user, loading } = useAuth();
  if (loading) return <Spin fullscreen />;
  if (user)
    return <Navigate to={user.mustChangePassword ? '/force-change-password' : '/'} replace />;
  return <Outlet />;
}
