import { MobilityStepScope } from '@ams/shared';
import { computeDueAt, type AnchorTime } from './host-time';

/**
 * 錨點事件展開為待辦。純函式，不碰資料庫。
 *
 *   - 以個人辦理：涵蓋的成員中，關係屬於適用對象者各一筆
 *   - 以戶辦理：涵蓋的成員中有任一位屬於適用對象時，事件一筆
 *   - 前置關係：前置步驟以個人辦理時對應同一成員的待辦，以戶辦理時對應事件的那一筆；
 *     以戶辦理的待辦相依個人步驟時，對應該事件所有成員的那個步驟。
 *     前置步驟在此事件沒有產生對應待辦（例如不適用於該成員）時，視為已滿足，不產生邊
 */

export interface StepForExpansion {
  id: string;
  code: string;
  scope: string;
  appliesTo: string[];
  offsetValue: number;
  offsetUnit: string;
  /** 前置步驟的代碼（同一版本、同一錨點事件） */
  dependsOn: string[];
}

export interface MemberForExpansion {
  id: string;
  relation: string;
}

export interface ExpandedTask {
  /** 展開結果內的識別鍵：「步驟代碼|成員 id」，以戶辦理者成員為 household */
  key: string;
  stepId: string;
  stepCode: string;
  memberId: string | null;
  dueAt: Date;
  /** 前置待辦的識別鍵 */
  prerequisiteKeys: string[];
}

const HOUSEHOLD = 'household';

export function taskKey(stepCode: string, memberId: string | null): string {
  return `${stepCode}|${memberId ?? HOUSEHOLD}`;
}

export function expandEvent(input: {
  steps: StepForExpansion[];
  members: MemberForExpansion[];
  anchor: AnchorTime;
  timeZone: string;
}): ExpandedTask[] {
  const { steps, members, anchor, timeZone } = input;
  const byCode = new Map(steps.map((s) => [s.code, s]));

  // 第一輪：產生待辦
  const tasks: ExpandedTask[] = [];
  for (const step of steps) {
    const applicable = members.filter((m) => step.appliesTo.includes(m.relation));
    if (applicable.length === 0) continue;
    const dueAt = computeDueAt(
      anchor,
      { value: step.offsetValue, unit: step.offsetUnit },
      timeZone,
    );
    const owners =
      step.scope === MobilityStepScope.HOUSEHOLD ? [null] : applicable.map((m) => m.id);
    for (const memberId of owners) {
      tasks.push({
        key: taskKey(step.code, memberId),
        stepId: step.id,
        stepCode: step.code,
        memberId,
        dueAt,
        prerequisiteKeys: [],
      });
    }
  }

  // 第二輪：對應前置待辦。只連到確實產生了的待辦，其餘視為已滿足
  const keys = new Set(tasks.map((t) => t.key));
  for (const task of tasks) {
    const step = byCode.get(task.stepCode)!;
    const prerequisites = new Set<string>();
    for (const code of step.dependsOn) {
      const prerequisite = byCode.get(code);
      if (!prerequisite) continue;
      if (prerequisite.scope === MobilityStepScope.HOUSEHOLD) {
        prerequisites.add(taskKey(code, null));
      } else if (task.memberId) {
        prerequisites.add(taskKey(code, task.memberId));
      } else {
        for (const member of members) prerequisites.add(taskKey(code, member.id));
      }
    }
    task.prerequisiteKeys = [...prerequisites].filter((key) => keys.has(key));
  }

  return tasks;
}
