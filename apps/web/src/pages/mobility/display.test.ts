import type { MobilityTask } from '@ams/shared';
import { describe, expect, it } from 'vitest';
import i18n from '../../i18n';
import { actionsFor, canUpload, fmtHostDue, offsetLabel, stepText, type Viewer } from './display';

function task(overrides: Partial<MobilityTask> & { owner?: string } = {}): MobilityTask {
  const { owner = 'assignee', ...rest } = overrides;
  return {
    id: 't1',
    eventId: 'e1',
    memberId: null,
    step: {
      code: 'arr.moving_in',
      offsetUnit: 'day',
      scope: 'household',
      deadlineKind: 'statutory',
      owner: owner as MobilityTask['step']['owner'],
      requiresEvidence: false,
      legalBasis: null,
      texts: {
        'zh-TW': { title: '轉入申報', description: null },
        en: { title: 'Moving-in notification', description: null },
        ja: { title: '転入届', description: null },
      },
    },
    status: 'todo',
    isWaiting: false,
    isOverdue: false,
    dueAt: '2027-03-15T14:59:59.999Z',
    blockedReason: null,
    completedAt: null,
    completedBy: null,
    prerequisiteTaskIds: [],
    evidence: [],
    activities: [],
    ...rest,
  };
}

const coordinator: Viewer = { canCoordinate: true, viewerIsAssignee: false, caseActive: true };
const assignee: Viewer = { canCoordinate: false, viewerIsAssignee: true, caseActive: true };

describe('外派頁面的顯示規則', () => {
  it('到期時間以派駐地時區呈現：以日計只顯示日期，以小時計含時刻', () => {
    // 日本 2027-03-15 23:59:59.999 是台灣的 22:59，日期相同；印度 22:30 不換算為台灣 01:00
    expect(fmtHostDue('2027-03-15T14:59:59.999Z', 'day', 'Asia/Tokyo')).toBe('2027-03-15');
    expect(fmtHostDue('2027-02-02T17:00:00.000Z', 'hour', 'Asia/Kolkata')).toBe('2027-02-02 22:30');
  });

  it('步驟名稱依介面語系挑選，缺少時退回繁中', () => {
    const texts = task().step.texts;
    expect(stepText(texts, 'ja')?.title).toBe('転入届');
    expect(stepText({ 'zh-TW': texts['zh-TW'] } as typeof texts, 'en')?.title).toBe('轉入申報');
  });

  it('偏移文字區分事件前後與單位', async () => {
    await i18n.changeLanguage('zh-TW');
    const t = i18n.t.bind(i18n);
    expect(offsetLabel(t, { anchorEvent: 'arrival', offsetValue: -60, offsetUnit: 'day' })).toBe(
      '抵達前 60 天',
    );
    expect(
      offsetLabel(t, { anchorEvent: 'address_change', offsetValue: 24, offsetUnit: 'hour' }),
    ).toBe('住址變更後 24 小時');
    expect(offsetLabel(t, { anchorEvent: 'arrival', offsetValue: 0, offsetUnit: 'day' })).toBe(
      '抵達當天',
    );
  });

  it('承辦人的動作依狀態轉換表', () => {
    expect(actionsFor(task({ status: 'todo' }), coordinator)).toEqual([
      'start',
      'complete',
      'block',
      'not_applicable',
    ]);
    expect(actionsFor(task({ status: 'blocked' }), coordinator)).toEqual([
      'unblock',
      'not_applicable',
    ]);
    expect(actionsFor(task({ status: 'done' }), coordinator)).toEqual(['reopen']);
  });

  it('外派者只能開始與完成自己負責的待辦', () => {
    expect(actionsFor(task({ status: 'todo' }), assignee)).toEqual(['start', 'complete']);
    expect(actionsFor(task({ status: 'todo', owner: 'coordinator' }), assignee)).toEqual([]);
    expect(actionsFor(task({ status: 'done' }), assignee)).toEqual([]);
  });

  it('已被取代的待辦與已結案的案件沒有任何動作，也不能上傳證明', () => {
    expect(actionsFor(task({ status: 'superseded' }), coordinator)).toEqual([]);
    expect(canUpload(task({ status: 'superseded' }), coordinator)).toBe(false);
    const closed = { ...coordinator, caseActive: false };
    expect(actionsFor(task(), closed)).toEqual([]);
    expect(canUpload(task(), closed)).toBe(false);
  });
});
