import { isMobilityCountry, MobilityDeadlineKind, SUPPORTED_LOCALES } from '@ams/shared';
import type { PlaybookFile } from './playbook-file';

/**
 * 手冊的語意檢核。
 *
 * 純函式，不碰資料庫：形狀已由 playbook-file 驗證過，這裡檢查步驟之間與內容的規則。
 * **收集所有問題後一次回傳**——審閱者一次修完，比修一個、匯入一次、再看下一個有效率得多。
 * 需要資料庫才能判定的規則（同生效日的版本是否已被採用）在匯入服務中檢查。
 */

export type PlaybookIssue =
  | { kind: 'unknown_country'; field: 'origin' | 'host'; country: string }
  | { kind: 'same_country'; country: string }
  | { kind: 'duplicate_code'; step: string }
  | { kind: 'unknown_dependency'; step: string; dependsOn: string }
  | { kind: 'cross_anchor_dependency'; step: string; dependsOn: string }
  | { kind: 'dependency_cycle'; steps: string[] }
  | { kind: 'missing_title'; step: string; locale: string }
  | { kind: 'missing_description'; step: string; locale: string }
  | { kind: 'unknown_locale'; step: string; locale: string }
  | { kind: 'statutory_without_legal_basis'; step: string }
  | { kind: 'needs_review'; step: string };

export function validatePlaybookFile(file: PlaybookFile): PlaybookIssue[] {
  const issues: PlaybookIssue[] = [];

  for (const field of ['origin', 'host'] as const) {
    if (!isMobilityCountry(file[field])) {
      issues.push({ kind: 'unknown_country', field, country: file[field] });
    }
  }
  if (file.origin === file.host) issues.push({ kind: 'same_country', country: file.host });

  // 代碼重複時以第一次出現者為準建立索引，其餘照常檢查，才不會因一個錯誤掩蓋其他錯誤
  const byCode = new Map<string, PlaybookFile['steps'][number]>();
  for (const step of file.steps) {
    if (byCode.has(step.code)) issues.push({ kind: 'duplicate_code', step: step.code });
    else byCode.set(step.code, step);
  }

  for (const step of file.steps) {
    for (const dependsOn of step.dependsOn) {
      const target = byCode.get(dependsOn);
      if (!target) issues.push({ kind: 'unknown_dependency', step: step.code, dependsOn });
      else if (target.anchor !== step.anchor) {
        issues.push({ kind: 'cross_anchor_dependency', step: step.code, dependsOn });
      }
    }

    const locales = Object.keys(step.texts);
    for (const locale of locales) {
      if (!(SUPPORTED_LOCALES as readonly string[]).includes(locale)) {
        issues.push({ kind: 'unknown_locale', step: step.code, locale });
      }
    }
    const hasDescription = locales.some((l) => step.texts[l]?.description !== undefined);
    for (const locale of SUPPORTED_LOCALES) {
      const text = step.texts[locale];
      if (!text) issues.push({ kind: 'missing_title', step: step.code, locale });
      else if (hasDescription && text.description === undefined) {
        issues.push({ kind: 'missing_description', step: step.code, locale });
      }
    }

    if (step.deadline === MobilityDeadlineKind.STATUTORY && !step.legalBasis) {
      issues.push({ kind: 'statutory_without_legal_basis', step: step.code });
    }
    if (step.needsReview) issues.push({ kind: 'needs_review', step: step.code });
  }

  for (const cycle of findCycles(byCode)) issues.push({ kind: 'dependency_cycle', steps: cycle });

  return issues;
}

/**
 * 找出相依圖中的環。每個環只回報一次，以環上的步驟代碼表示（依相依方向排列）。
 * 不存在的引用在此忽略，已由 unknown_dependency 回報。
 */
function findCycles(byCode: Map<string, { dependsOn: string[] }>): string[][] {
  const cycles: string[][] = [];
  const done = new Set<string>();
  const onPath: string[] = [];
  const onPathSet = new Set<string>();

  const visit = (code: string) => {
    if (done.has(code)) return;
    if (onPathSet.has(code)) {
      cycles.push(onPath.slice(onPath.indexOf(code)));
      return;
    }
    onPath.push(code);
    onPathSet.add(code);
    for (const next of byCode.get(code)?.dependsOn ?? []) {
      if (byCode.has(next)) visit(next);
    }
    onPath.pop();
    onPathSet.delete(code);
    done.add(code);
  };

  for (const code of byCode.keys()) visit(code);
  return cycles;
}

/** 把檢核問題轉為給審閱者看的一行說明。匯入指令是開發工具，訊息直接使用繁體中文。 */
export function describePlaybookIssue(issue: PlaybookIssue): string {
  switch (issue.kind) {
    case 'unknown_country':
      return `${issue.field === 'origin' ? '派出國' : '派駐國'} ${issue.country} 不在系統已知時區的國家中`;
    case 'same_country':
      return `派出國與派駐國相同（${issue.country}）`;
    case 'duplicate_code':
      return `步驟代碼重複：${issue.step}`;
    case 'unknown_dependency':
      return `步驟 ${issue.step} 相依的 ${issue.dependsOn} 不存在`;
    case 'cross_anchor_dependency':
      return `步驟 ${issue.step} 相依的 ${issue.dependsOn} 由不同的錨點事件觸發`;
    case 'dependency_cycle':
      return `相依成環：${[...issue.steps, issue.steps[0]].join(' → ')}`;
    case 'missing_title':
      return `步驟 ${issue.step} 缺少 ${issue.locale} 的名稱`;
    case 'missing_description':
      return `步驟 ${issue.step} 有說明，但缺少 ${issue.locale} 的說明`;
    case 'unknown_locale':
      return `步驟 ${issue.step} 的 ${issue.locale} 不是系統支援的語系`;
    case 'statutory_without_legal_basis':
      return `步驟 ${issue.step} 為法定期限但未載明法源`;
    case 'needs_review':
      return `步驟 ${issue.step} 仍標記為待查證（needsReview）`;
  }
}
