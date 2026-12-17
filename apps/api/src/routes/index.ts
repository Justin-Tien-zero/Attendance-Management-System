import type { PrismaClient } from '@prisma/client';
import { Router } from 'express';
import type { Env } from '../config/env';
import type { Logger } from '../lib/logger';
import { createApprovalRouter } from '../modules/approval/approval.routes';
import { createRuleRouter } from '../modules/approval/rule.routes';
import { createAttendanceRouter } from '../modules/attendance/attendance.routes';
import { createMissingPunchRouter } from '../modules/attendance/missing-punch.routes';
import { createAuthRouter } from '../modules/auth/auth.routes';
import { createBalanceRouter } from '../modules/balance/balance.routes';
import { createLeaveTypeRouter } from '../modules/balance/leave-type.routes';
import { createHolidayRouter } from '../modules/calendar/holiday.routes';
import { createScheduleRouter } from '../modules/calendar/schedule.routes';
import { createDashboardRouter } from '../modules/dashboard/dashboard.routes';
import { createDepartmentRouter } from '../modules/departments/department.routes';
import { createDeputyRouter } from '../modules/deputy/deputy.routes';
import type { HandbookPorts } from '../modules/handbook/create-ports';
import { createHandbookRouter } from '../modules/handbook/handbook.routes';
import type { MailPort } from '../modules/mail/mail-port';
import { createAttachmentRouter } from '../modules/leave/attachment.routes';
import { createLeaveRouter } from '../modules/leave/leave.routes';
import { createMailRouter } from '../modules/mail/mail.routes';
import { createMobilityRouter } from '../modules/mobility/mobility.routes';
import { createOvertimeRouter } from '../modules/overtime/overtime.routes';
import { createReportRouter } from '../modules/report/report.routes';
import { createSettingsRouter } from '../modules/settings/settings.routes';
import { createShiftRouter } from '../modules/shift/shift.routes';
import { createUserRouter } from '../modules/users/user.routes';

export interface RouterDeps {
  env: Env;
  logger: Logger;
  prisma: PrismaClient;
  mailer: MailPort;
  /** 手冊問答的外部服務。未提供（undefined）時依環境變數建立，null 表示停用 */
  handbookPorts?: HandbookPorts | null;
}

/**
 * API 路由總表。各領域的路由於後續任務陸續掛載於此。
 */
export function createApiRouter(deps: RouterDeps): Router {
  const router = Router();

  router.get('/health', (_req, res) => {
    res.status(200).json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  router.use('/auth', createAuthRouter(deps));
  router.use('/mail', createMailRouter(deps));
  router.use('/departments', createDepartmentRouter(deps));
  router.use('/users', createUserRouter(deps));
  router.use('/work-schedules', createScheduleRouter(deps));
  router.use('/dashboard', createDashboardRouter(deps));
  router.use('/holidays', createHolidayRouter(deps));
  router.use('/shifts', createShiftRouter(deps));
  router.use('/attendance', createAttendanceRouter(deps));
  router.use('/missing-punches', createMissingPunchRouter(deps));
  router.use('/leave-types', createLeaveTypeRouter(deps));
  router.use('/balances', createBalanceRouter(deps));
  router.use('/approval-rules', createRuleRouter(deps));
  router.use('/approvals', createApprovalRouter(deps));
  router.use('/leaves', createLeaveRouter(deps));
  router.use('/attachments', createAttachmentRouter(deps));
  router.use('/overtimes', createOvertimeRouter(deps));
  router.use('/deputies', createDeputyRouter(deps));
  router.use('/reports', createReportRouter(deps));
  router.use('/settings', createSettingsRouter(deps));
  router.use('/handbook', createHandbookRouter(deps));
  router.use('/mobility', createMobilityRouter(deps));

  return router;
}
