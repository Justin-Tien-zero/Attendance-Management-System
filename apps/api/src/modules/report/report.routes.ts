import {
  anomalyQuerySchema,
  balanceOverviewQuerySchema,
  departmentReportQuerySchema,
  localeFromLanguageTag,
  localeSchema,
  monthlyReportQuerySchema,
  type AnomalyQuery,
  type Locale,
  type BalanceOverviewQuery,
  type DepartmentReportQuery,
  type MonthlyReportQuery,
} from '@ams/shared';
import type { PrismaClient } from '@prisma/client';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import type { Env } from '../../config/env';
import { formatDateTime } from '../../lib/datetime';
import { authenticate, requireAuth, requirePasswordChanged } from '../../middleware/auth';
import { asyncHandler } from '../../middleware/error';
import { query, validate } from '../../middleware/validate';
import { assertCanAccessUser } from '../users/visibility.service';
import { assertExportSize, buildCsv, headersFor, type CsvHeaderKey } from './csv';
import { buildMonthlyReport } from './monthly.service';
import { buildBalanceOverview, buildDepartmentReport, listAnomalies } from './report.service';

export interface ReportRouterDeps {
  prisma: PrismaClient;
  env: Env;
}

const localeQuery = z.object({ locale: localeSchema.optional() });

/**
 * 匯出語系：查詢參數優先，其次 Accept-Language 的首選語言，都沒有時用系統預設。
 *
 * Accept-Language 採與前端偵測相同的前綴規則，兩邊對「不認得的語言」才會一致
 * （一律英文）。只看首選項：使用者把哪個語言排第一，就代表他想讀哪個語言。
 */
function exportLocale(req: Request): Locale {
  const q = (req.query as { locale?: Locale }).locale;
  if (q) return q;
  const preferred = String(req.headers['accept-language'] ?? '')
    .split(',')[0]
    ?.split(';')[0];
  return localeFromLanguageTag(preferred);
}

function sendCsv(res: Response, filename: string, csv: string): void {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    "attachment; filename*=UTF-8''" + encodeURIComponent(filename),
  );
  res.send(csv);
}

const fmt = (iso: string | null, locale: string) =>
  iso ? formatDateTime(new Date(iso), locale) : '';
const pad2 = (n: number) => String(n).padStart(2, '0');

const DAILY_COLUMNS: CsvHeaderKey[] = [
  'date',
  'isWorkingDay',
  'clockInAt',
  'clockOutAt',
  'workMinutes',
  'status',
  'leaveTypeCode',
  'leaveMinutes',
  'overtimeMinutes',
];
const SUMMARY_COLUMNS: CsvHeaderKey[] = [
  'employeeNo',
  'userName',
  'departmentName',
  'expectedDays',
  'attendedDays',
  'workMinutes',
  'lateCount',
  'lateMinutes',
  'earlyLeaveCount',
  'earlyLeaveMinutes',
  'missingPunchDays',
  'absentDays',
  'correctedDays',
  'leaveMinutes',
  'overtimeMinutes',
  'overtimeCompOffMinutes',
  'overtimePaymentMinutes',
];
const ANOMALY_COLUMNS: CsvHeaderKey[] = [
  'date',
  'employeeNo',
  'userName',
  'departmentName',
  'anomalyType',
  'clockInAt',
  'clockOutAt',
];
const BALANCE_COLUMNS: CsvHeaderKey[] = [
  'employeeNo',
  'userName',
  'departmentName',
  'leaveTypeCode',
  'grantedMinutes',
  'usedMinutes',
  'availableMinutes',
  'expiringMinutes',
  'nextExpiryAt',
];

export function createReportRouter({ prisma, env }: ReportRouterDeps): Router {
  const router = Router();
  router.use(authenticate(env), requirePasswordChanged);

  router.get(
    '/monthly',
    validate({ query: monthlyReportQuerySchema.merge(localeQuery) }),
    asyncHandler(async (req, res) => {
      const actor = requireAuth(req);
      const q = query<MonthlyReportQuery>(req);
      const userId = q.userId ?? actor.userId;
      await assertCanAccessUser(prisma, actor, userId);
      res.json(await buildMonthlyReport(prisma, userId, q.year, q.month));
    }),
  );

  router.get(
    '/monthly/export',
    validate({ query: monthlyReportQuerySchema.merge(localeQuery) }),
    asyncHandler(async (req, res) => {
      const actor = requireAuth(req);
      const q = query<MonthlyReportQuery>(req);
      const userId = q.userId ?? actor.userId;
      await assertCanAccessUser(prisma, actor, userId);
      const locale = exportLocale(req);
      const report = await buildMonthlyReport(prisma, userId, q.year, q.month);
      assertExportSize(report.days.length, env.EXPORT_MAX_ROWS);

      const rows = report.days.map((d) => [
        d.date,
        d.isWorkingDay ? 'Y' : 'N',
        fmt(d.clockInAt, locale),
        fmt(d.clockOutAt, locale),
        d.workMinutes,
        d.status,
        d.leaveTypeCode,
        d.leaveMinutes,
        d.overtimeMinutes,
      ]);
      const name = `attendance-${report.summary.employeeNo}-${q.year}-${pad2(q.month)}.csv`;
      sendCsv(res, name, buildCsv(headersFor(locale, DAILY_COLUMNS), rows));
    }),
  );

  router.get(
    '/department',
    validate({ query: departmentReportQuerySchema.merge(localeQuery) }),
    asyncHandler(async (req, res) => {
      const actor = requireAuth(req);
      const q = query<DepartmentReportQuery>(req);
      res.json({ items: await buildDepartmentReport(prisma, actor, q) });
    }),
  );

  router.get(
    '/department/export',
    validate({ query: departmentReportQuerySchema.merge(localeQuery) }),
    asyncHandler(async (req, res) => {
      const actor = requireAuth(req);
      const q = query<DepartmentReportQuery>(req);
      const locale = exportLocale(req);
      const items = await buildDepartmentReport(prisma, actor, q);
      assertExportSize(items.length, env.EXPORT_MAX_ROWS);

      const rows = items.map((r) => [
        r.employeeNo,
        r.userName,
        r.departmentName,
        r.expectedDays,
        r.attendedDays,
        r.workMinutes,
        r.lateCount,
        r.lateMinutes,
        r.earlyLeaveCount,
        r.earlyLeaveMinutes,
        r.missingPunchDays,
        r.absentDays,
        r.correctedDays,
        r.leaveMinutes,
        r.overtimeMinutes,
        r.overtimeCompOffMinutes,
        r.overtimePaymentMinutes,
      ]);
      const name = `department-${q.year}-${pad2(q.month)}.csv`;
      sendCsv(res, name, buildCsv(headersFor(locale, SUMMARY_COLUMNS), rows));
    }),
  );

  router.get(
    '/anomalies',
    validate({ query: anomalyQuerySchema.merge(localeQuery) }),
    asyncHandler(async (req, res) => {
      const actor = requireAuth(req);
      const q = query<AnomalyQuery>(req);
      if (q.userId) await assertCanAccessUser(prisma, actor, q.userId);
      const rows = await listAnomalies(prisma, actor, q);
      const start = (q.page - 1) * q.pageSize;
      res.json({
        items: rows.slice(start, start + q.pageSize),
        page: q.page,
        pageSize: q.pageSize,
        total: rows.length,
      });
    }),
  );

  router.get(
    '/anomalies/export',
    validate({ query: anomalyQuerySchema.merge(localeQuery) }),
    asyncHandler(async (req, res) => {
      const actor = requireAuth(req);
      const q = query<AnomalyQuery>(req);
      if (q.userId) await assertCanAccessUser(prisma, actor, q.userId);
      const locale = exportLocale(req);
      const items = await listAnomalies(prisma, actor, q);
      assertExportSize(items.length, env.EXPORT_MAX_ROWS);
      const rows = items.map((r) => [
        r.date,
        r.employeeNo,
        r.userName,
        r.departmentName,
        r.type,
        fmt(r.clockInAt, locale),
        fmt(r.clockOutAt, locale),
      ]);
      sendCsv(
        res,
        `anomalies-${q.from}-${q.to}.csv`,
        buildCsv(headersFor(locale, ANOMALY_COLUMNS), rows),
      );
    }),
  );

  router.get(
    '/balances',
    validate({ query: balanceOverviewQuerySchema.merge(localeQuery) }),
    asyncHandler(async (req, res) => {
      const actor = requireAuth(req);
      const q = query<BalanceOverviewQuery>(req);
      const rows = await buildBalanceOverview(prisma, actor, q);
      const start = (q.page - 1) * q.pageSize;
      res.json({
        items: rows.slice(start, start + q.pageSize),
        page: q.page,
        pageSize: q.pageSize,
        total: rows.length,
      });
    }),
  );

  router.get(
    '/balances/export',
    validate({ query: balanceOverviewQuerySchema.merge(localeQuery) }),
    asyncHandler(async (req, res) => {
      const actor = requireAuth(req);
      const q = query<BalanceOverviewQuery>(req);
      const locale = exportLocale(req);
      const items = await buildBalanceOverview(prisma, actor, q);
      assertExportSize(items.length, env.EXPORT_MAX_ROWS);
      const rows = items.map((r) => [
        r.employeeNo,
        r.userName,
        r.departmentName,
        r.leaveTypeCode,
        r.grantedMinutes,
        r.usedMinutes,
        r.availableMinutes,
        r.expiringMinutes,
        r.nextExpiryAt,
      ]);
      sendCsv(res, 'balances.csv', buildCsv(headersFor(locale, BALANCE_COLUMNS), rows));
    }),
  );

  return router;
}
