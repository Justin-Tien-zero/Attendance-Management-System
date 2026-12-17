import { ALL_MOBILITY_TASK_ACTIONS, ALL_MOBILITY_TASK_STATUSES } from '@ams/shared';
import { describe, expect, it } from 'vitest';
import { transition } from './task-transition';

describe('待辦狀態轉換', () => {
  it.each([
    ['start', 'todo', 'in_progress'],
    ['complete', 'todo', 'done'],
    ['complete', 'in_progress', 'done'],
    ['block', 'todo', 'blocked'],
    ['block', 'in_progress', 'blocked'],
    ['unblock', 'blocked', 'todo'],
    ['not_applicable', 'todo', 'not_applicable'],
    ['not_applicable', 'blocked', 'not_applicable'],
    ['reopen', 'done', 'todo'],
    ['reopen', 'not_applicable', 'todo'],
  ] as const)('%s：%s → %s', (action, from, to) => {
    expect(transition(action, from)).toEqual({ ok: true, to });
  });

  it.each([
    ['unblock', 'todo'],
    ['complete', 'blocked'],
    ['complete', 'done'],
    ['start', 'in_progress'],
    ['reopen', 'todo'],
    ['block', 'done'],
  ] as const)('%s 對 %s 是不合法的轉換', (action, from) => {
    expect(transition(action, from)).toEqual({ ok: false, reason: 'invalid' });
  });

  it('已被取代的待辦拒絕任何動作，且與一般的不合法轉換區分', () => {
    for (const action of ALL_MOBILITY_TASK_ACTIONS) {
      expect(transition(action, 'superseded')).toEqual({ ok: false, reason: 'closed' });
    }
  });

  it('沒有任何動作能把待辦轉為已被取代', () => {
    for (const action of ALL_MOBILITY_TASK_ACTIONS) {
      for (const from of ALL_MOBILITY_TASK_STATUSES) {
        const result = transition(action, from);
        if (result.ok) expect(result.to).not.toBe('superseded');
      }
    }
  });
});
