import {
  MobilityTaskAction,
  MobilityTaskStatus,
  type MobilityTaskAction as Action,
  type MobilityTaskStatus as Status,
} from '@ams/shared';

/**
 * 待辦的狀態轉換表（design D6）。
 *
 * 「已被取代」只由系統在住址變更時寫入，之後任何動作都不接受，以 'closed' 與一般的
 * 不合法轉換區分開來，前端才能顯示「這筆已被取代」而不是「這個操作不能做」。
 */
const TRANSITIONS: Record<Action, { from: readonly Status[]; to: Status }> = {
  [MobilityTaskAction.START]: {
    from: [MobilityTaskStatus.TODO],
    to: MobilityTaskStatus.IN_PROGRESS,
  },
  [MobilityTaskAction.COMPLETE]: {
    from: [MobilityTaskStatus.TODO, MobilityTaskStatus.IN_PROGRESS],
    to: MobilityTaskStatus.DONE,
  },
  [MobilityTaskAction.BLOCK]: {
    from: [MobilityTaskStatus.TODO, MobilityTaskStatus.IN_PROGRESS],
    to: MobilityTaskStatus.BLOCKED,
  },
  [MobilityTaskAction.UNBLOCK]: {
    from: [MobilityTaskStatus.BLOCKED],
    to: MobilityTaskStatus.TODO,
  },
  [MobilityTaskAction.NOT_APPLICABLE]: {
    from: [MobilityTaskStatus.TODO, MobilityTaskStatus.IN_PROGRESS, MobilityTaskStatus.BLOCKED],
    to: MobilityTaskStatus.NOT_APPLICABLE,
  },
  [MobilityTaskAction.REOPEN]: {
    from: [MobilityTaskStatus.DONE, MobilityTaskStatus.NOT_APPLICABLE],
    to: MobilityTaskStatus.TODO,
  },
};

export type TransitionResult =
  { ok: true; to: Status } | { ok: false; reason: 'closed' | 'invalid' };

export function transition(action: Action, current: Status): TransitionResult {
  if (current === MobilityTaskStatus.SUPERSEDED) return { ok: false, reason: 'closed' };
  const rule = TRANSITIONS[action];
  return rule.from.includes(current) ? { ok: true, to: rule.to } : { ok: false, reason: 'invalid' };
}

/** 外派者本人可以做的動作（僅限負責方為本人的待辦）。其餘動作只有承辦人能做。 */
export const ASSIGNEE_ACTIONS: readonly Action[] = [
  MobilityTaskAction.START,
  MobilityTaskAction.COMPLETE,
];
