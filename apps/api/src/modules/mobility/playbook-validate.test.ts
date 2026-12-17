import { describe, expect, it } from 'vitest';
import type { PlaybookFile, PlaybookStepFile } from './playbook-file';
import { describePlaybookIssue, validatePlaybookFile } from './playbook-validate';

const TEXTS = {
  'zh-TW': { title: '步驟' },
  en: { title: 'Step' },
  ja: { title: '手続き' },
};

function step(code: string, overrides: Partial<PlaybookStepFile> = {}): PlaybookStepFile {
  return {
    code,
    anchor: 'arrival',
    offset: { value: 14, unit: 'day' },
    appliesTo: ['self'],
    scope: 'person',
    deadline: 'internal',
    owner: 'assignee',
    requiresEvidence: false,
    needsReview: false,
    dependsOn: [],
    texts: TEXTS,
    ...overrides,
  };
}

function file(steps: PlaybookStepFile[], overrides: Partial<PlaybookFile> = {}): PlaybookFile {
  return { origin: 'TW', host: 'JP', effectiveFrom: '2027-01-01', steps, ...overrides };
}

describe('validatePlaybookFile', () => {
  it('合法的手冊沒有任何問題', () => {
    const issues = validatePlaybookFile(
      file([
        step('a'),
        step('b', { dependsOn: ['a'], deadline: 'statutory', legalBasis: '入管法' }),
      ]),
    );
    expect(issues).toEqual([]);
  });

  it('相依成環：指出環上的步驟', () => {
    const issues = validatePlaybookFile(
      file([step('a', { dependsOn: ['b'] }), step('b', { dependsOn: ['a'] })]),
    );
    expect(issues).toEqual([{ kind: 'dependency_cycle', steps: ['a', 'b'] }]);
  });

  it('依賴自己也是環', () => {
    const issues = validatePlaybookFile(file([step('a', { dependsOn: ['a'] })]));
    expect(issues).toEqual([{ kind: 'dependency_cycle', steps: ['a'] }]);
  });

  it('三個步驟的環只回報一次', () => {
    const issues = validatePlaybookFile(
      file([
        step('a', { dependsOn: ['b'] }),
        step('b', { dependsOn: ['c'] }),
        step('c', { dependsOn: ['a'] }),
      ]),
    );
    expect(issues.filter((i) => i.kind === 'dependency_cycle')).toHaveLength(1);
  });

  it('引用不存在的步驟：指出該引用', () => {
    const issues = validatePlaybookFile(file([step('a', { dependsOn: ['ghost'] })]));
    expect(issues).toEqual([{ kind: 'unknown_dependency', step: 'a', dependsOn: 'ghost' }]);
  });

  it('相依跨越錨點事件被拒絕', () => {
    const issues = validatePlaybookFile(
      file([step('a'), step('b', { anchor: 'address_change', dependsOn: ['a'] })]),
    );
    expect(issues).toEqual([{ kind: 'cross_anchor_dependency', step: 'b', dependsOn: 'a' }]);
  });

  it('缺少語系：指出缺少的語系與步驟', () => {
    const { ja: _ja, ...withoutJa } = TEXTS;
    const issues = validatePlaybookFile(file([step('a', { texts: withoutJa })]));
    expect(issues).toEqual([{ kind: 'missing_title', step: 'a', locale: 'ja' }]);
  });

  it('有說明的步驟，每種語系都要有說明', () => {
    const issues = validatePlaybookFile(
      file([step('a', { texts: { ...TEXTS, en: { title: 'Step', description: 'Detail' } } })]),
    );
    expect(issues.map((i) => i.kind)).toEqual(['missing_description', 'missing_description']);
  });

  it('不支援的語系鍵被拒絕', () => {
    const issues = validatePlaybookFile(
      file([step('a', { texts: { ...TEXTS, ko: { title: '단계' } } })]),
    );
    expect(issues).toEqual([{ kind: 'unknown_locale', step: 'a', locale: 'ko' }]);
  });

  it('法定期限未載明法源被拒絕', () => {
    const issues = validatePlaybookFile(file([step('a', { deadline: 'statutory' })]));
    expect(issues).toEqual([{ kind: 'statutory_without_legal_basis', step: 'a' }]);
  });

  it('尚有待查證的步驟被拒絕並指出該步驟', () => {
    const issues = validatePlaybookFile(file([step('a'), step('b', { needsReview: true })]));
    expect(issues).toEqual([{ kind: 'needs_review', step: 'b' }]);
  });

  it('步驟代碼重複被拒絕', () => {
    const issues = validatePlaybookFile(file([step('a'), step('a')]));
    expect(issues).toEqual([{ kind: 'duplicate_code', step: 'a' }]);
  });

  it('派駐國不在時區表中被拒絕', () => {
    const issues = validatePlaybookFile(file([step('a')], { host: 'SG' }));
    expect(issues).toEqual([{ kind: 'unknown_country', field: 'host', country: 'SG' }]);
  });

  it('多項錯誤一次列出', () => {
    const { ja: _ja, ...withoutJa } = TEXTS;
    const issues = validatePlaybookFile(
      file([step('a', { dependsOn: ['b'] }), step('b', { dependsOn: ['a'], texts: withoutJa })]),
    );
    expect(issues.map((i) => i.kind).sort()).toEqual(['dependency_cycle', 'missing_title']);
  });

  it('每種問題都有給審閱者看的說明', () => {
    const issues = validatePlaybookFile(
      file(
        [
          step('a', { dependsOn: ['a', 'ghost'], deadline: 'statutory', needsReview: true }),
          step('a'),
        ],
        { origin: 'XX', host: 'XX' },
      ),
    );
    for (const issue of issues) expect(describePlaybookIssue(issue)).not.toBe('');
  });
});
