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
import enOvertime from './en/overtime.json';
import enReport from './en/report.json';
import enShift from './en/shift.json';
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
import zhOvertime from './zh-TW/overtime.json';
import zhReport from './zh-TW/report.json';
import zhShift from './zh-TW/shift.json';

/** 所有語系的字典。兩種語系的鍵集合必須完全相同，由測試保證。 */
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
    // 此頁暫時只有英文：兩份字典的值相同，鍵集合仍一致，日後補翻譯只需改這裡的值
    dashboard: zhDashboard,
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
    errors: enErrors,
  },
} as const;

export const NAMESPACES = Object.keys(resources['zh-TW']) as (keyof (typeof resources)['zh-TW'])[];
