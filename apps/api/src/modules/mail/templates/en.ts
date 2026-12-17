import { MOBILITY_REMINDER_LEAD_DAYS } from '@ams/shared';
import { mobilityTaskList, type MobilityListWords } from './mobility-labels';
import { escapeHtml, link, wrapHtml, type TemplateSet } from './types';

/** English email templates. */
export const en: TemplateSet = {
  account_credentials: (d) => {
    const title = 'Your attendance system account is ready';
    const lines = [
      `Hello ${d.name},`,
      'An administrator has created an account for you. Here are your sign-in details:',
      `Email: ${d.email}`,
      `Temporary password: ${d.temporaryPassword}`,
      'For security reasons you will be asked to change this password the first time you sign in.',
      `Sign in at: ${d.loginUrl}`,
    ];
    return {
      subject: title,
      text: lines.join('\n\n'),
      html: wrapHtml(title, [
        escapeHtml(`Hello ${d.name},`),
        'An administrator has created an account for you. Here are your sign-in details:',
        `Email: <strong>${escapeHtml(d.email)}</strong>`,
        `Temporary password: <strong>${escapeHtml(d.temporaryPassword)}</strong>`,
        'For security reasons you will be asked to change this password the first time you sign in.',
        link(d.loginUrl, 'Sign in'),
      ]),
    };
  },

  password_reset: (d) => {
    const title = 'Reset your password';
    const lines = [
      `Hello ${d.name},`,
      'We received a request to reset your password. Use the link below to choose a new one:',
      d.resetUrl,
      `This link expires in ${d.expiresInHours} hours and can only be used once.`,
      'If you did not request this, you can ignore this email. Your password will not change.',
    ];
    return {
      subject: title,
      text: lines.join('\n\n'),
      html: wrapHtml(title, [
        escapeHtml(`Hello ${d.name},`),
        'We received a request to reset your password. Use the link below to choose a new one:',
        link(d.resetUrl, 'Reset password'),
        escapeHtml(`This link expires in ${d.expiresInHours} hours and can only be used once.`),
        'If you did not request this, you can ignore this email. Your password will not change.',
      ]),
    };
  },

  approval_pending: (d) => {
    const kind = d.requestKind === 'leave' ? 'leave request' : 'overtime request';
    const subject = `[Awaiting approval] ${d.requesterName} - ${kind}`;
    const detail = d.leaveTypeName ? `Leave type: ${d.leaveTypeName}` : '';
    const lines = [
      `Hello ${d.approverName},`,
      `${d.requesterName} submitted a ${kind} that is waiting for your approval.`,
      detail,
      `Period: ${d.period}`,
      `Duration: ${d.duration}`,
      `Review it here: ${d.requestUrl}`,
    ].filter(Boolean);
    return {
      subject,
      text: lines.join('\n\n'),
      html: wrapHtml(subject, [
        escapeHtml(`Hello ${d.approverName},`),
        escapeHtml(`${d.requesterName} submitted a ${kind} that is waiting for your approval.`),
        ...(detail ? [escapeHtml(detail)] : []),
        escapeHtml(`Period: ${d.period}`),
        escapeHtml(`Duration: ${d.duration}`),
        link(d.requestUrl, 'Review request'),
      ]),
    };
  },

  approval_approved: (d) => {
    const kind = d.requestKind === 'leave' ? 'leave request' : 'overtime request';
    const subject = `[Approved] Your ${kind}`;
    const detail = d.leaveTypeName ? `Leave type: ${d.leaveTypeName}` : '';
    const lines = [
      `Hello ${d.requesterName},`,
      `Your ${kind} has cleared every approval step and is now approved.`,
      detail,
      `Period: ${d.period}`,
      `Duration: ${d.duration}`,
      `View it here: ${d.requestUrl}`,
    ].filter(Boolean);
    return {
      subject,
      text: lines.join('\n\n'),
      html: wrapHtml(subject, [
        escapeHtml(`Hello ${d.requesterName},`),
        escapeHtml(`Your ${kind} has cleared every approval step and is now approved.`),
        ...(detail ? [escapeHtml(detail)] : []),
        escapeHtml(`Period: ${d.period}`),
        escapeHtml(`Duration: ${d.duration}`),
        link(d.requestUrl, 'View request'),
      ]),
    };
  },

  approval_rejected: (d) => {
    const kind = d.requestKind === 'leave' ? 'leave request' : 'overtime request';
    const subject = `[Rejected] Your ${kind}`;
    const detail = d.leaveTypeName ? `Leave type: ${d.leaveTypeName}` : '';
    const lines = [
      `Hello ${d.requesterName},`,
      `Your ${kind} was rejected by ${d.approverName}.`,
      detail,
      `Period: ${d.period}`,
      `Comment: ${d.comment}`,
      `View it here: ${d.requestUrl}`,
    ].filter(Boolean);
    return {
      subject,
      text: lines.join('\n\n'),
      html: wrapHtml(subject, [
        escapeHtml(`Hello ${d.requesterName},`),
        escapeHtml(`Your ${kind} was rejected by ${d.approverName}.`),
        ...(detail ? [escapeHtml(detail)] : []),
        escapeHtml(`Period: ${d.period}`),
        `Comment: ${escapeHtml(d.comment)}`,
        link(d.requestUrl, 'View request'),
      ]),
    };
  },

  deputy_invitation: (d) => {
    const subject = `[Deputy request] ${d.requesterName} named you as deputy`;
    const lines = [
      `Hello ${d.deputyName},`,
      `${d.requesterName} has named you as their deputy while they are on leave.`,
      `Coverage period: ${d.period}`,
      'Please confirm whether you accept this deputy assignment:',
      d.respondUrl,
      'Their leave request cannot clear its final approval step until you respond.',
    ];
    return {
      subject,
      text: lines.join('\n\n'),
      html: wrapHtml(subject, [
        escapeHtml(`Hello ${d.deputyName},`),
        escapeHtml(`${d.requesterName} has named you as their deputy while they are on leave.`),
        escapeHtml(`Coverage period: ${d.period}`),
        link(d.respondUrl, 'Respond now'),
        'Their leave request cannot clear its final approval step until you respond.',
      ]),
    };
  },

  deputy_response: (d) => {
    const result = d.accepted ? 'accepted' : 'declined';
    const subject = `[Deputy response] ${d.deputyName} ${result} the assignment`;
    const lines = [
      `Hello ${d.requesterName},`,
      `Your chosen deputy ${d.deputyName} has ${result} the assignment.`,
      d.accepted ? '' : `Reason: ${d.reason ?? ''}`,
      d.accepted ? '' : 'Please name another deputy, otherwise the request cannot be approved.',
      `View it here: ${d.requestUrl}`,
    ].filter(Boolean);
    return {
      subject,
      text: lines.join('\n\n'),
      html: wrapHtml(subject, [
        escapeHtml(`Hello ${d.requesterName},`),
        escapeHtml(`Your chosen deputy ${d.deputyName} has ${result} the assignment.`),
        ...(d.accepted ? [] : [`Reason: ${escapeHtml(d.reason ?? '')}`]),
        ...(d.accepted
          ? []
          : ['Please name another deputy, otherwise the request cannot be approved.']),
        link(d.requestUrl, 'View request'),
      ]),
    };
  },

  mobility_task_reminder: (d) => {
    const n = d.tasks.length;
    const subject = `[Global mobility] ${n} ${n === 1 ? 'task is' : 'tasks are'} due soon`;
    const list = mobilityTaskList(d.tasks, 'en', EN_WORDS);
    const intro = `The following relocation tasks are due within ${MOBILITY_REMINDER_LEAD_DAYS} days. Please complete them before the deadline. Due times are local times:`;
    const outro =
      'Once done, mark each task as completed in the system. If you need help, contact your mobility coordinator.';
    return {
      subject,
      text: [`Hello ${d.recipientName},`, intro, ...list.text, outro].join('\n\n'),
      html: wrapHtml(subject, [
        escapeHtml(`Hello ${d.recipientName},`),
        intro,
        ...list.html,
        outro,
      ]),
    };
  },

  mobility_task_overdue: (d) => {
    const n = d.tasks.length;
    const subject = `[Global mobility] ${n} overdue ${n === 1 ? 'task' : 'tasks'}`;
    const list = mobilityTaskList(d.tasks, 'en', EN_WORDS);
    const intro =
      'The following relocation tasks are past their due time and not yet completed. Due times are local times:';
    const outro =
      'Please check on their progress. If a task cannot proceed for now, mark it as blocked in the system and record the reason.';
    return {
      subject,
      text: [`Hello ${d.recipientName},`, intro, ...list.text, outro].join('\n\n'),
      html: wrapHtml(subject, [
        escapeHtml(`Hello ${d.recipientName},`),
        intro,
        ...list.html,
        outro,
      ]),
    };
  },
};

const EN_WORDS: MobilityListWords = {
  household: (name) => `${name} (household)`,
  duePrefix: 'Due: ',
  separator: ' | ',
};
