import { MOBILITY_REMINDER_LEAD_DAYS } from '@ams/shared';
import { mobilityTaskList, type MobilityListWords } from './mobility-labels';
import { escapeHtml, link, wrapHtml, type TemplateSet } from './types';

/**
 * 日本語メールテンプレート。
 *
 * 用語は add-japanese-locale の design.md にある術語表に従う：
 * 簽核＝承認、代理人＝代行者、接受代理＝承諾。全形字與半形英數之間不留空白
 * （收件人行的「氏名 様」除外，那是日文書信的慣例）。台湾の制度を日本の制度と誤認させる語は使わない。
 */
export const ja: TemplateSet = {
  account_credentials: (d) => {
    const title = '勤怠管理システムのアカウントが作成されました';
    const lines = [
      `${d.name} 様`,
      'システム管理者があなたのアカウントを作成しました。ログイン情報は以下のとおりです。',
      `ログインID：${d.email}`,
      `ワンタイムパスワード：${d.temporaryPassword}`,
      'セキュリティのため、初回ログイン時にパスワードの変更をお願いします。',
      `ログインURL：${d.loginUrl}`,
    ];
    return {
      subject: title,
      text: lines.join('\n\n'),
      html: wrapHtml(title, [
        escapeHtml(`${d.name} 様`),
        'システム管理者があなたのアカウントを作成しました。ログイン情報は以下のとおりです。',
        `ログインID：<strong>${escapeHtml(d.email)}</strong>`,
        `ワンタイムパスワード：<strong>${escapeHtml(d.temporaryPassword)}</strong>`,
        'セキュリティのため、初回ログイン時にパスワードの変更をお願いします。',
        link(d.loginUrl, 'ログインする'),
      ]),
    };
  },

  password_reset: (d) => {
    const title = 'パスワードの再設定';
    const lines = [
      `${d.name} 様`,
      'パスワード再設定のリクエストを受け付けました。以下のリンクから新しいパスワードを設定してください。',
      d.resetUrl,
      `このリンクの有効期限は${d.expiresInHours}時間で、一度のみ使用できます。`,
      'このリクエストに心当たりがない場合は、本メールを破棄してください。パスワードは変更されません。',
    ];
    return {
      subject: title,
      text: lines.join('\n\n'),
      html: wrapHtml(title, [
        escapeHtml(`${d.name} 様`),
        'パスワード再設定のリクエストを受け付けました。以下のリンクから新しいパスワードを設定してください。',
        link(d.resetUrl, 'パスワードを再設定する'),
        escapeHtml(`このリンクの有効期限は${d.expiresInHours}時間で、一度のみ使用できます。`),
        'このリクエストに心当たりがない場合は、本メールを破棄してください。パスワードは変更されません。',
      ]),
    };
  },

  approval_pending: (d) => {
    const kind = d.requestKind === 'leave' ? '休暇申請' : '残業申請';
    const subject = `[承認待ち] ${d.requesterName}さんの${kind}`;
    const detail = d.leaveTypeName ? `休暇種別：${d.leaveTypeName}` : '';
    const lines = [
      `${d.approverName} 様`,
      `${d.requesterName}さんから${kind}が提出され、あなたの承認を待っています。`,
      detail,
      `期間：${d.period}`,
      `時間数：${d.duration}`,
      `システムで処理してください：${d.requestUrl}`,
    ].filter(Boolean);
    return {
      subject,
      text: lines.join('\n\n'),
      html: wrapHtml(subject, [
        escapeHtml(`${d.approverName} 様`),
        escapeHtml(`${d.requesterName}さんから${kind}が提出され、あなたの承認を待っています。`),
        ...(detail ? [escapeHtml(detail)] : []),
        escapeHtml(`期間：${d.period}`),
        escapeHtml(`時間数：${d.duration}`),
        link(d.requestUrl, '承認画面へ'),
      ]),
    };
  },

  approval_approved: (d) => {
    const kind = d.requestKind === 'leave' ? '休暇申請' : '残業申請';
    const subject = `[承認済み] あなたの${kind}`;
    const detail = d.leaveTypeName ? `休暇種別：${d.leaveTypeName}` : '';
    const lines = [
      `${d.requesterName} 様`,
      `あなたの${kind}はすべての承認段階を経て承認されました。`,
      detail,
      `期間：${d.period}`,
      `時間数：${d.duration}`,
      `申請内容を確認：${d.requestUrl}`,
    ].filter(Boolean);
    return {
      subject,
      text: lines.join('\n\n'),
      html: wrapHtml(subject, [
        escapeHtml(`${d.requesterName} 様`),
        escapeHtml(`あなたの${kind}はすべての承認段階を経て承認されました。`),
        ...(detail ? [escapeHtml(detail)] : []),
        escapeHtml(`期間：${d.period}`),
        escapeHtml(`時間数：${d.duration}`),
        link(d.requestUrl, '申請内容を確認'),
      ]),
    };
  },

  approval_rejected: (d) => {
    const kind = d.requestKind === 'leave' ? '休暇申請' : '残業申請';
    const subject = `[却下] あなたの${kind}`;
    const detail = d.leaveTypeName ? `休暇種別：${d.leaveTypeName}` : '';
    const lines = [
      `${d.requesterName} 様`,
      `あなたの${kind}は${d.approverName}さんにより却下されました。`,
      detail,
      `期間：${d.period}`,
      `却下理由：${d.comment}`,
      `申請内容を確認：${d.requestUrl}`,
    ].filter(Boolean);
    return {
      subject,
      text: lines.join('\n\n'),
      html: wrapHtml(subject, [
        escapeHtml(`${d.requesterName} 様`),
        escapeHtml(`あなたの${kind}は${d.approverName}さんにより却下されました。`),
        ...(detail ? [escapeHtml(detail)] : []),
        escapeHtml(`期間：${d.period}`),
        `却下理由：${escapeHtml(d.comment)}`,
        link(d.requestUrl, '申請内容を確認'),
      ]),
    };
  },

  deputy_invitation: (d) => {
    const subject = `[代行依頼] ${d.requesterName}さんがあなたを代行者に指定しました`;
    const lines = [
      `${d.deputyName} 様`,
      `${d.requesterName}さんが休暇期間中の業務代行者としてあなたを指定しました。`,
      `代行期間：${d.period}`,
      'システムで代行を承諾するかどうか回答してください：',
      d.respondUrl,
      'あなたが回答するまで、この休暇申請は最終承認を完了できません。',
    ];
    return {
      subject,
      text: lines.join('\n\n'),
      html: wrapHtml(subject, [
        escapeHtml(`${d.deputyName} 様`),
        escapeHtml(`${d.requesterName}さんが休暇期間中の業務代行者としてあなたを指定しました。`),
        escapeHtml(`代行期間：${d.period}`),
        link(d.respondUrl, '回答する'),
        'あなたが回答するまで、この休暇申請は最終承認を完了できません。',
      ]),
    };
  },

  deputy_response: (d) => {
    // 「し」要放在這裡：「承諾＋ました」「辞退＋ました」都不合文法
    const result = d.accepted ? '承諾し' : '辞退し';
    const subject = `[代行回答] ${d.deputyName}さんが代行を${result}ました`;
    const lines = [
      `${d.requesterName} 様`,
      `指定した代行者の${d.deputyName}さんが今回の代行を${result}ました。`,
      d.accepted ? '' : `辞退理由：${d.reason ?? ''}`,
      d.accepted
        ? ''
        : '別の代行者を指定してください。指定しない場合、休暇申請の承認を完了できません。',
      `申請内容を確認：${d.requestUrl}`,
    ].filter(Boolean);
    return {
      subject,
      text: lines.join('\n\n'),
      html: wrapHtml(subject, [
        escapeHtml(`${d.requesterName} 様`),
        escapeHtml(`指定した代行者の${d.deputyName}さんが今回の代行を${result}ました。`),
        ...(d.accepted ? [] : [`辞退理由：${escapeHtml(d.reason ?? '')}`]),
        ...(d.accepted
          ? []
          : ['別の代行者を指定してください。指定しない場合、休暇申請の承認を完了できません。']),
        link(d.requestUrl, '申請内容を確認'),
      ]),
    };
  },

  mobility_task_reminder: (d) => {
    const subject = `[海外赴任] 期限が近いタスク（${d.tasks.length}件）`;
    const list = mobilityTaskList(d.tasks, 'ja', JA_WORDS);
    const intro = `以下の海外赴任の手続きは${MOBILITY_REMINDER_LEAD_DAYS}日以内に期限を迎えます。期限までに完了してください。期限は現地時間です。`;
    const outro =
      '完了したら、システム上でタスクを完了にしてください。ご不明な点は担当者にお問い合わせください。';
    return {
      subject,
      text: [`${d.recipientName} 様`, intro, ...list.text, outro].join('\n\n'),
      html: wrapHtml(subject, [escapeHtml(`${d.recipientName} 様`), intro, ...list.html, outro]),
    };
  },

  mobility_task_overdue: (d) => {
    const subject = `[海外赴任] 期限超過のタスク（${d.tasks.length}件）`;
    const list = mobilityTaskList(d.tasks, 'ja', JA_WORDS);
    const intro =
      '以下の海外赴任の手続きは期限を過ぎていますが、まだ完了していません。期限は現地時間です。';
    const outro =
      '進捗をご確認ください。当面対応できない場合は、システム上で保留にして理由を記録してください。';
    return {
      subject,
      text: [`${d.recipientName} 様`, intro, ...list.text, outro].join('\n\n'),
      html: wrapHtml(subject, [escapeHtml(`${d.recipientName} 様`), intro, ...list.html, outro]),
    };
  },
};

const JA_WORDS: MobilityListWords = {
  household: (name) => `${name}さん（世帯）`,
  duePrefix: '期限：',
  separator: '｜',
};
