import { describe, expect, it } from 'vitest';
import { expandEvent, taskKey, type StepForExpansion } from './expand';

const SELF = { id: 'm-self', relation: 'self' };
const SPOUSE = { id: 'm-spouse', relation: 'spouse' };
const CHILD = { id: 'm-child', relation: 'child' };
const ANCHOR = { occurredOn: '2027-04-01', occurredMinute: null };

function step(code: string, overrides: Partial<StepForExpansion> = {}): StepForExpansion {
  return {
    id: `id-${code}`,
    code,
    scope: 'person',
    appliesTo: ['self', 'spouse', 'child'],
    offsetValue: 14,
    offsetUnit: 'day',
    dependsOn: [],
    ...overrides,
  };
}

function expand(steps: StepForExpansion[], members = [SELF, SPOUSE, CHILD]) {
  return expandEvent({ steps, members, anchor: ANCHOR, timeZone: 'Asia/Tokyo' });
}

describe('expandEvent', () => {
  it('依適用對象展開：只適用子女的個人步驟只有子女有待辦', () => {
    const tasks = expand([step('school', { appliesTo: ['child'] })]);
    expect(tasks.map((t) => t.memberId)).toEqual(['m-child']);
  });

  it('以個人辦理：每位適用成員各一筆', () => {
    const tasks = expand([step('card')]);
    expect(tasks.map((t) => t.memberId)).toEqual(['m-self', 'm-spouse', 'm-child']);
  });

  it('以戶辦理：涵蓋本人、配偶與子女的事件只產生一筆', () => {
    const tasks = expand([
      step('moving_in', { scope: 'household', appliesTo: ['self', 'spouse'] }),
    ]);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]!.memberId).toBeNull();
  });

  it('沒有任何涵蓋成員屬於適用對象時不產生待辦', () => {
    const tasks = expand([step('spouse_only', { appliesTo: ['spouse'] })], [SELF]);
    expect(tasks).toEqual([]);
  });

  it('個人步驟相依個人步驟：對應同一成員', () => {
    const tasks = expand([step('a'), step('b', { dependsOn: ['a'] })], [SELF, SPOUSE]);
    const b = tasks.find((t) => t.key === taskKey('b', 'm-spouse'))!;
    expect(b.prerequisiteKeys).toEqual([taskKey('a', 'm-spouse')]);
  });

  it('個人步驟相依以戶步驟：對應事件的那一筆', () => {
    const tasks = expand([
      step('household', { scope: 'household' }),
      step('b', { dependsOn: ['household'] }),
    ]);
    for (const task of tasks.filter((t) => t.stepCode === 'b')) {
      expect(task.prerequisiteKeys).toEqual([taskKey('household', null)]);
    }
  });

  it('以戶步驟相依個人步驟：對應所有成員的那個步驟', () => {
    const tasks = expand(
      [step('a'), step('household', { scope: 'household', dependsOn: ['a'] })],
      [SELF, SPOUSE],
    );
    const household = tasks.find((t) => t.memberId === null)!;
    expect(household.prerequisiteKeys).toEqual([taskKey('a', 'm-self'), taskKey('a', 'm-spouse')]);
  });

  it('前置步驟不適用於該成員：配偶的待辦沒有未滿足的前置待辦', () => {
    const tasks = expand(
      [step('self_only', { appliesTo: ['self'] }), step('b', { dependsOn: ['self_only'] })],
      [SELF, SPOUSE],
    );
    expect(tasks.find((t) => t.key === taskKey('b', 'm-spouse'))!.prerequisiteKeys).toEqual([]);
    expect(tasks.find((t) => t.key === taskKey('b', 'm-self'))!.prerequisiteKeys).toEqual([
      taskKey('self_only', 'm-self'),
    ]);
  });

  it('每筆待辦依步驟的偏移計算到期時間點', () => {
    const tasks = expand([step('pre', { offsetValue: -60 })], [SELF]);
    expect(tasks[0]!.dueAt.toISOString()).toBe('2027-01-31T14:59:59.999Z');
  });
});
