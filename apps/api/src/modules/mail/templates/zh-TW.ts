import { MOBILITY_REMINDER_LEAD_DAYS } from '@ams/shared';
import { mobilityTaskList, type MobilityListWords } from './mobility-labels';
import { escapeHtml, link, wrapHtml, type TemplateSet } from './types';

/** 繁體中文郵件模板。 */
export const zhTW: TemplateSet = {
  account_credentials: (d) => {
    const title = '您的出缺勤管理系統帳號已建立';
    const lines = [
      `${d.name} 您好，`,
      '系統管理員已為您建立帳號，以下是登入資訊：',
      `登入帳號：${d.email}`,
      `一次性密碼：${d.temporaryPassword}`,
      '基於安全考量，首次登入時系統會要求您立即變更密碼。',
      `登入網址：${d.loginUrl}`,
    ];
    return {
      subject: title,
      text: lines.join('\n\n'),
      html: wrapHtml(title, [
        escapeHtml(`${d.name} 您好，`),
        '系統管理員已為您建立帳號，以下是登入資訊：',
        `登入帳號：<strong>${escapeHtml(d.email)}</strong>`,
        `一次性密碼：<strong>${escapeHtml(d.temporaryPassword)}</strong>`,
        '基於安全考量，首次登入時系統會要求您立即變更密碼。',
        link(d.loginUrl, '前往登入'),
      ]),
    };
  },

  password_reset: (d) => {
    const title = '重設您的密碼';
    const lines = [
      `${d.name} 您好，`,
      '我們收到了您的密碼重設請求。請點擊下方連結設定新密碼：',
      d.resetUrl,
      `此連結將於 ${d.expiresInHours} 小時後失效，且僅能使用一次。`,
      '若您並未提出此請求，請忽略本郵件，您的密碼不會有任何變更。',
    ];
    return {
      subject: title,
      text: lines.join('\n\n'),
      html: wrapHtml(title, [
        escapeHtml(`${d.name} 您好，`),
        '我們收到了您的密碼重設請求。請點擊下方連結設定新密碼：',
        link(d.resetUrl, '重設密碼'),
        escapeHtml(`此連結將於 ${d.expiresInHours} 小時後失效，且僅能使用一次。`),
        '若您並未提出此請求，請忽略本郵件，您的密碼不會有任何變更。',
      ]),
    };
  },

  approval_pending: (d) => {
    const kind = d.requestKind === 'leave' ? '請假單' : '加班單';
    const subject = `[待簽核] ${d.requesterName} 的${kind}`;
    const detail = d.leaveTypeName ? `假別：${d.leaveTypeName}` : '';
    const lines = [
      `${d.approverName} 您好，`,
      `${d.requesterName} 提出了一張${kind}，等待您簽核。`,
      detail,
      `期間：${d.period}`,
      `時數：${d.duration}`,
      `請前往系統處理：${d.requestUrl}`,
    ].filter(Boolean);
    return {
      subject,
      text: lines.join('\n\n'),
      html: wrapHtml(subject, [
        escapeHtml(`${d.approverName} 您好，`),
        escapeHtml(`${d.requesterName} 提出了一張${kind}，等待您簽核。`),
        ...(detail ? [escapeHtml(detail)] : []),
        escapeHtml(`期間：${d.period}`),
        escapeHtml(`時數：${d.duration}`),
        link(d.requestUrl, '前往簽核'),
      ]),
    };
  },

  approval_approved: (d) => {
    const kind = d.requestKind === 'leave' ? '請假單' : '加班單';
    const subject = `[已核准] 您的${kind}`;
    const detail = d.leaveTypeName ? `假別：${d.leaveTypeName}` : '';
    const lines = [
      `${d.requesterName} 您好，`,
      `您的${kind}已完成所有簽核關卡並核准。`,
      detail,
      `期間：${d.period}`,
      `時數：${d.duration}`,
      `查看單據：${d.requestUrl}`,
    ].filter(Boolean);
    return {
      subject,
      text: lines.join('\n\n'),
      html: wrapHtml(subject, [
        escapeHtml(`${d.requesterName} 您好，`),
        escapeHtml(`您的${kind}已完成所有簽核關卡並核准。`),
        ...(detail ? [escapeHtml(detail)] : []),
        escapeHtml(`期間：${d.period}`),
        escapeHtml(`時數：${d.duration}`),
        link(d.requestUrl, '查看單據'),
      ]),
    };
  },

  approval_rejected: (d) => {
    const kind = d.requestKind === 'leave' ? '請假單' : '加班單';
    const subject = `[已駁回] 您的${kind}`;
    const detail = d.leaveTypeName ? `假別：${d.leaveTypeName}` : '';
    const lines = [
      `${d.requesterName} 您好，`,
      `您的${kind}已被 ${d.approverName} 駁回。`,
      detail,
      `期間：${d.period}`,
      `駁回意見：${d.comment}`,
      `查看單據：${d.requestUrl}`,
    ].filter(Boolean);
    return {
      subject,
      text: lines.join('\n\n'),
      html: wrapHtml(subject, [
        escapeHtml(`${d.requesterName} 您好，`),
        escapeHtml(`您的${kind}已被 ${d.approverName} 駁回。`),
        ...(detail ? [escapeHtml(detail)] : []),
        escapeHtml(`期間：${d.period}`),
        `駁回意見：${escapeHtml(d.comment)}`,
        link(d.requestUrl, '查看單據'),
      ]),
    };
  },

  deputy_invitation: (d) => {
    const subject = `[代理邀請] ${d.requesterName} 指定您為代理人`;
    const lines = [
      `${d.deputyName} 您好，`,
      `${d.requesterName} 在請假期間指定您為職務代理人。`,
      `代理期間：${d.period}`,
      '請前往系統確認是否接受此代理：',
      d.respondUrl,
      '在您回覆之前，該假單無法完成最後一關簽核。',
    ];
    return {
      subject,
      text: lines.join('\n\n'),
      html: wrapHtml(subject, [
        escapeHtml(`${d.deputyName} 您好，`),
        escapeHtml(`${d.requesterName} 在請假期間指定您為職務代理人。`),
        escapeHtml(`代理期間：${d.period}`),
        link(d.respondUrl, '前往回覆'),
        '在您回覆之前，該假單無法完成最後一關簽核。',
      ]),
    };
  },

  deputy_response: (d) => {
    const result = d.accepted ? '接受' : '拒絕';
    const subject = `[代理回覆] ${d.deputyName} 已${result}代理`;
    const lines = [
      `${d.requesterName} 您好，`,
      `您指定的代理人 ${d.deputyName} 已${result}此次代理。`,
      d.accepted ? '' : `拒絕原因：${d.reason ?? ''}`,
      d.accepted ? '' : '請重新指定其他代理人，否則假單無法完成簽核。',
      `查看單據：${d.requestUrl}`,
    ].filter(Boolean);
    return {
      subject,
      text: lines.join('\n\n'),
      html: wrapHtml(subject, [
        escapeHtml(`${d.requesterName} 您好，`),
        escapeHtml(`您指定的代理人 ${d.deputyName} 已${result}此次代理。`),
        ...(d.accepted ? [] : [`拒絕原因：${escapeHtml(d.reason ?? '')}`]),
        ...(d.accepted ? [] : ['請重新指定其他代理人，否則假單無法完成簽核。']),
        link(d.requestUrl, '查看單據'),
      ]),
    };
  },

  mobility_task_reminder: (d) => {
    const subject = `[外派待辦] ${d.tasks.length} 項手續即將到期`;
    const list = mobilityTaskList(d.tasks, 'zh-TW', ZH_WORDS);
    const intro = `以下外派手續將在 ${MOBILITY_REMINDER_LEAD_DAYS} 天內到期，請於期限前完成。到期時間為當地時間：`;
    const outro = '完成後請在系統中標記為已完成；需要協助時請聯絡外派承辦人。';
    return {
      subject,
      text: [`${d.recipientName} 您好，`, intro, ...list.text, outro].join('\n\n'),
      html: wrapHtml(subject, [
        escapeHtml(`${d.recipientName} 您好，`),
        intro,
        ...list.html,
        outro,
      ]),
    };
  },

  mobility_task_overdue: (d) => {
    const subject = `[外派逾期] ${d.tasks.length} 項手續已逾期`;
    const list = mobilityTaskList(d.tasks, 'zh-TW', ZH_WORDS);
    const intro = '以下外派手續已超過到期時間，尚未完成。到期時間為當地時間：';
    const outro = '請確認辦理進度；若暫時無法辦理，請在系統中標記卡關並記錄原因。';
    return {
      subject,
      text: [`${d.recipientName} 您好，`, intro, ...list.text, outro].join('\n\n'),
      html: wrapHtml(subject, [
        escapeHtml(`${d.recipientName} 您好，`),
        intro,
        ...list.html,
        outro,
      ]),
    };
  },
};

const ZH_WORDS: MobilityListWords = {
  household: (name) => `${name}（全戶）`,
  duePrefix: '到期：',
  separator: '｜',
};
