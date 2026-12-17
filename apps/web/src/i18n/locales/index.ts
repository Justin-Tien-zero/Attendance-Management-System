import type { Locale } from '@ams/shared';
import enAdmin from './en/admin.json';
import enApproval from './en/approval.json';
import enAttendance from './en/attendance.json';
import enAuth from './en/auth.json';
import enCommon from './en/common.json';
import enDashboard from './en/dashboard.json';
import enDeputy from './en/deputy.json';
import enErrors from './en/errors.json';
import enHandbook from './en/handbook.json';
import enLeave from './en/leave.json';
import enMobility from './en/mobility.json';
import enOvertime from './en/overtime.json';
import enReport from './en/report.json';
import enShift from './en/shift.json';
import jaAdmin from './ja/admin.json';
import jaApproval from './ja/approval.json';
import jaAttendance from './ja/attendance.json';
import jaAuth from './ja/auth.json';
import jaCommon from './ja/common.json';
import jaDashboard from './ja/dashboard.json';
import jaDeputy from './ja/deputy.json';
import jaErrors from './ja/errors.json';
import jaHandbook from './ja/handbook.json';
import jaLeave from './ja/leave.json';
import jaMobility from './ja/mobility.json';
import jaOvertime from './ja/overtime.json';
import jaReport from './ja/report.json';
import jaShift from './ja/shift.json';
import zhAdmin from './zh-TW/admin.json';
import zhApproval from './zh-TW/approval.json';
import zhAttendance from './zh-TW/attendance.json';
import zhAuth from './zh-TW/auth.json';
import zhCommon from './zh-TW/common.json';
import zhDashboard from './zh-TW/dashboard.json';
import zhDeputy from './zh-TW/deputy.json';
import zhErrors from './zh-TW/errors.json';
import zhHandbook from './zh-TW/handbook.json';
import zhLeave from './zh-TW/leave.json';
import zhMobility from './zh-TW/mobility.json';
import zhOvertime from './zh-TW/overtime.json';
import zhReport from './zh-TW/report.json';
import zhShift from './zh-TW/shift.json';

/** 鍵集合的基準語系：其餘語系的字典都必須與它的鍵完全相同，由一致性測試保證。 */
export const REFERENCE_LOCALE = 'zh-TW' satisfies Locale;

/**
 * 所有語系的字典。
 *
 * `satisfies Record<Locale, unknown>` 讓 shared 新增語系而此處漏登記時在型別檢查失敗；
 * 鍵集合是否一致則交給 consistency.test.ts。
 */
export const resources = {
  'zh-TW': {
    common: zhCommon,
    auth: zhAuth,
    attendance: zhAttendance,
    leave: zhLeave,
    overtime: zhOvertime,
    approval: zhApproval,
    deputy: zhDeputy,
    report: zhReport,
    admin: zhAdmin,
    handbook: zhHandbook,
    shift: zhShift,
    dashboard: zhDashboard,
    mobility: zhMobility,
    errors: zhErrors,
  },
  en: {
    common: enCommon,
    auth: enAuth,
    attendance: enAttendance,
    leave: enLeave,
    overtime: enOvertime,
    approval: enApproval,
    deputy: enDeputy,
    report: enReport,
    admin: enAdmin,
    handbook: enHandbook,
    shift: enShift,
    dashboard: enDashboard,
    mobility: enMobility,
    errors: enErrors,
  },
  ja: {
    common: jaCommon,
    auth: jaAuth,
    attendance: jaAttendance,
    leave: jaLeave,
    overtime: jaOvertime,
    approval: jaApproval,
    deputy: jaDeputy,
    report: jaReport,
    admin: jaAdmin,
    handbook: jaHandbook,
    shift: jaShift,
    dashboard: jaDashboard,
    mobility: jaMobility,
    errors: jaErrors,
  },
} as const satisfies Record<Locale, unknown>;

export const NAMESPACES = Object.keys(
  resources[REFERENCE_LOCALE],
) as (keyof (typeof resources)[typeof REFERENCE_LOCALE])[];
