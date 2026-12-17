import {
  FALLBACK_LOCALE,
  MOBILITY_COUNTRY_TIMEZONES,
  MobilityTaskAction,
  MobilityTaskStatus,
  type Locale,
  type MobilityCountry,
  type MobilityStep,
  type MobilityStepText,
  type MobilityTask,
  type MobilityTaskAction as Action,
  type MobilityTaskStatus as Status,
} from '@ams/shared';
import dayjs from 'dayjs';
import type { TFunction } from 'i18next';

/**
 * 外派頁面共用的顯示規則。
 *
 * 手冊文字是內容而非介面字串，依介面語系從手冊中挑選，挑不到時退回繁中；
 * 到期時間一律以派駐地時區呈現（以日計只顯示日期），與郵件的規則相同。
 */

export function stepText(
  texts: Partial<Record<Locale, MobilityStepText>>,
  locale: string,
): MobilityStepText | null {
  return (
    texts[locale as Locale] ?? texts[FALLBACK_LOCALE] ?? Object.values(texts).find(Boolean) ?? null
  );
}

export function hostTimezoneOf(country: MobilityCountry): string {
  return MOBILITY_COUNTRY_TIMEZONES[country];
}

/** 派駐地時區的到期時間：以日計 `YYYY-MM-DD`，以小時計 `YYYY-MM-DD HH:mm`。 */
export function fmtHostDue(dueAt: string, unit: string, timeZone: string): string {
  return dayjs(dueAt)
    .tz(timeZone)
    .format(unit === 'hour' ? 'YYYY-MM-DD HH:mm' : 'YYYY-MM-DD');
}

export function fmtHostDate(instant: string, timeZone: string): string {
  return dayjs(instant).tz(timeZone).format('YYYY-MM-DD');
}

/** 偏移的文字，例如「抵達後 14 天」「抵達前 60 天」「住址變更後 24 小時」。 */
export function offsetLabel(
  t: TFunction,
  step: Pick<MobilityStep, 'anchorEvent' | 'offsetValue' | 'offsetUnit'>,
): string {
  const event = t('mobility:anchorEvent.' + step.anchorEvent);
  if (step.offsetValue === 0) return t('mobility:offset.sameDay', { event });
  const unit = step.offsetUnit === 'hour' ? 'hour' : 'day';
  const dir = step.offsetValue < 0 ? 'Before' : 'After';
  return t(`mobility:offset.${unit}${dir}`, { event, count: Math.abs(step.offsetValue) });
}

/** 與伺服端 task-transition.ts 相同的轉換表，只用來決定要顯示哪些按鈕；伺服端仍逐次檢查。 */
const ALLOWED_FROM: Record<Action, readonly Status[]> = {
  [MobilityTaskAction.START]: [MobilityTaskStatus.TODO],
  [MobilityTaskAction.COMPLETE]: [MobilityTaskStatus.TODO, MobilityTaskStatus.IN_PROGRESS],
  [MobilityTaskAction.BLOCK]: [MobilityTaskStatus.TODO, MobilityTaskStatus.IN_PROGRESS],
  [MobilityTaskAction.UNBLOCK]: [MobilityTaskStatus.BLOCKED],
  [MobilityTaskAction.NOT_APPLICABLE]: [
    MobilityTaskStatus.TODO,
    MobilityTaskStatus.IN_PROGRESS,
    MobilityTaskStatus.BLOCKED,
  ],
  [MobilityTaskAction.REOPEN]: [MobilityTaskStatus.DONE, MobilityTaskStatus.NOT_APPLICABLE],
};

const ASSIGNEE_ACTIONS: readonly Action[] = [MobilityTaskAction.START, MobilityTaskAction.COMPLETE];

export interface Viewer {
  canCoordinate: boolean;
  viewerIsAssignee: boolean;
  caseActive: boolean;
}

/** 檢視者對這筆待辦可以做的動作。 */
export function actionsFor(task: MobilityTask, viewer: Viewer): Action[] {
  if (!viewer.caseActive || task.status === MobilityTaskStatus.SUPERSEDED) return [];
  const mayAct = (action: Action) =>
    viewer.canCoordinate ||
    (viewer.viewerIsAssignee &&
      task.step.owner === 'assignee' &&
      ASSIGNEE_ACTIONS.includes(action));
  return (Object.keys(ALLOWED_FROM) as Action[]).filter(
    (action) => ALLOWED_FROM[action].includes(task.status) && mayAct(action),
  );
}

/** 可否上傳證明：案件進行中、待辦未被取代，且為承辦人或外派者本人。 */
export function canUpload(task: MobilityTask, viewer: Viewer): boolean {
  return (
    viewer.caseActive &&
    task.status !== MobilityTaskStatus.SUPERSEDED &&
    (viewer.canCoordinate || viewer.viewerIsAssignee)
  );
}

export const TASK_STATUS_COLORS: Record<Status, string> = {
  todo: 'default',
  in_progress: 'processing',
  blocked: 'warning',
  done: 'success',
  not_applicable: 'default',
  superseded: 'default',
};
