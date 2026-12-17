import { lazy, Suspense } from 'react';
import { createBrowserRouter } from 'react-router-dom';
import { AppLayout } from '../layout/AppLayout';
import { LoginPage } from '../pages/auth/LoginPage';
import { ForgotPasswordPage, ResetPasswordPage } from '../pages/auth/PasswordResetPages';
import { ForceChangePasswordPage } from '../pages/auth/ForceChangePasswordPage';
import { ProfilePage } from '../pages/auth/ProfilePage';
import { AttendancePage } from '../pages/attendance/AttendancePage';
import { MissingPunchFormPage } from '../pages/attendance/MissingPunchFormPage';
import { MissingPunchListPage } from '../pages/attendance/MissingPunchListPage';
import { MissingPunchDetailPage } from '../pages/attendance/MissingPunchDetailPage';
import { DashboardPage } from '../pages/DashboardPage';
import { LeaveFormPage } from '../pages/leave/LeaveFormPage';
import { LeaveListPage } from '../pages/leave/LeaveListPage';
import { LeaveDetailPage } from '../pages/leave/LeaveDetailPage';
import { OvertimeFormPage } from '../pages/overtime/OvertimeFormPage';
import { OvertimeListPage } from '../pages/overtime/OvertimeListPage';
import { OvertimeDetailPage } from '../pages/overtime/OvertimeDetailPage';
import { ApprovalsPage } from '../pages/approval/ApprovalsPage';
import { DeputiesPage } from '../pages/deputy/DeputiesPage';
import { HandbookPage } from '../pages/handbook/HandbookPage';
import { ReportsPage } from '../pages/report/ReportsPage';
import { UsersPage } from '../pages/admin/UsersPage';
import { DepartmentsPage } from '../pages/admin/DepartmentsPage';
import { SchedulesPage } from '../pages/admin/SchedulesPage';
import { HolidaysPage } from '../pages/admin/HolidaysPage';
import { LeaveTypesPage } from '../pages/admin/LeaveTypesPage';
import { ApprovalRulesPage } from '../pages/admin/ApprovalRulesPage';
import { BalancesPage } from '../pages/admin/BalancesPage';
import { SettingsPage } from '../pages/admin/SettingsPage';
import { EmailLogsPage } from '../pages/admin/EmailLogsPage';
import { MyShiftsPage } from '../pages/shift/MyShiftsPage';
import { ShiftRosterPage } from '../pages/shift/ShiftRosterPage';
import { MobilityCoordinatorsPage } from '../pages/admin/MobilityCoordinatorsPage';
import { MobilityCaseDetailPage } from '../pages/mobility/MobilityCaseDetailPage';
import { MobilityCasesPage } from '../pages/mobility/MobilityCasesPage';
import { MobilityPlaybooksPage } from '../pages/mobility/MobilityPlaybooksPage';
import {
  RedirectIfAuthenticated,
  RequireAdmin,
  RequireAdminOrManager,
  RequireAuth,
  RequireMobilityCoordinator,
  RequireShiftScheduler,
} from './guards';

const admin = (el: React.ReactNode) => <RequireAdmin>{el}</RequireAdmin>;

/** 外派後台：管理者或擁有任一國承辦權限者；沒有權限時顯示權限不足 */
const mobility = (el: React.ReactNode) => (
  <RequireMobilityCoordinator>{el}</RequireMobilityCoordinator>
);

/** 儀表板一頁就佔掉整個圖表套件，動態載入讓不進這頁的人不必下載 */
const HrDashboardPage = lazy(() =>
  import('../pages/dashboard/HrDashboardPage').then((m) => ({ default: m.HrDashboardPage })),
);

const adminOrManager = (el: React.ReactNode) => (
  <RequireAdminOrManager>
    <Suspense fallback={null}>{el}</Suspense>
  </RequireAdminOrManager>
);

export const router = createBrowserRouter([
  {
    element: <RedirectIfAuthenticated />,
    children: [
      { path: '/login', element: <LoginPage /> },
      { path: '/forgot-password', element: <ForgotPasswordPage /> },
      { path: '/reset-password', element: <ResetPasswordPage /> },
    ],
  },
  {
    element: <RequireAuth />,
    children: [
      { path: '/force-change-password', element: <ForceChangePasswordPage /> },
      {
        element: <AppLayout />,
        children: [
          { path: '/', element: <DashboardPage /> },
          { path: '/profile', element: <ProfilePage /> },
          { path: '/attendance', element: <AttendancePage /> },
          { path: '/my-shifts', element: <MyShiftsPage /> },
          {
            path: '/shift-roster',
            element: (
              <RequireShiftScheduler>
                <ShiftRosterPage />
              </RequireShiftScheduler>
            ),
          },
          { path: '/missing-punches', element: <MissingPunchListPage /> },
          { path: '/missing-punches/new', element: <MissingPunchFormPage /> },
          { path: '/missing-punches/:id', element: <MissingPunchDetailPage /> },
          { path: '/leaves', element: <LeaveListPage /> },
          { path: '/leaves/new', element: <LeaveFormPage /> },
          { path: '/leaves/:id', element: <LeaveDetailPage /> },
          { path: '/overtimes', element: <OvertimeListPage /> },
          { path: '/overtimes/new', element: <OvertimeFormPage /> },
          { path: '/overtimes/:id', element: <OvertimeDetailPage /> },
          { path: '/approvals', element: <ApprovalsPage /> },
          { path: '/deputies', element: <DeputiesPage /> },
          { path: '/handbook', element: <HandbookPage /> },
          { path: '/reports', element: <ReportsPage /> },
          { path: '/reports/:tab', element: <ReportsPage /> },
          { path: '/hr-dashboard', element: adminOrManager(<HrDashboardPage />) },
          { path: '/mobility/cases', element: mobility(<MobilityCasesPage />) },
          { path: '/mobility/cases/:id', element: mobility(<MobilityCaseDetailPage />) },
          { path: '/mobility/playbooks', element: mobility(<MobilityPlaybooksPage />) },
          { path: '/admin/users', element: admin(<UsersPage />) },
          { path: '/admin/departments', element: admin(<DepartmentsPage />) },
          { path: '/admin/schedules', element: admin(<SchedulesPage />) },
          { path: '/admin/holidays', element: admin(<HolidaysPage />) },
          { path: '/admin/leave-types', element: admin(<LeaveTypesPage />) },
          { path: '/admin/approval-rules', element: admin(<ApprovalRulesPage />) },
          { path: '/admin/balances', element: admin(<BalancesPage />) },
          { path: '/admin/settings', element: admin(<SettingsPage />) },
          { path: '/admin/email-logs', element: admin(<EmailLogsPage />) },
          { path: '/admin/mobility-coordinators', element: admin(<MobilityCoordinatorsPage />) },
        ],
      },
    ],
  },
]);
