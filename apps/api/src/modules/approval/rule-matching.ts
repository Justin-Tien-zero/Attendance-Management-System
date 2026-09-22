/**
 * 簽核規則匹配的純函式。
 *
 * 多條規則同時符合時，採用最具體的一條：具體程度依序比較假別、部門、區間，
 * 皆相同時採用建立時間較晚者。
 */

export interface RuleSpec {
  id: string;
  requestType: string;
  leaveTypeId: string | null;
  departmentId: string | null;
  minMinutes: number | null;
  maxMinutes: number | null;
  requiredSteps: number;
  isDefault: boolean;
  createdAt: Date;
}

export interface MatchContext {
  requestType: string;
  leaveTypeId: string | null;
  departmentId: string | null;
  minutes: number;
}

/** 規則是否適用於此單據。範圍欄位為 null 表示不限。 */
export function ruleApplies(rule: RuleSpec, ctx: MatchContext): boolean {
  if (rule.requestType !== ctx.requestType) return false;
  if (rule.leaveTypeId !== null && rule.leaveTypeId !== ctx.leaveTypeId) return false;
  if (rule.departmentId !== null && rule.departmentId !== ctx.departmentId) return false;
  if (rule.minMinutes !== null && ctx.minutes < rule.minMinutes) return false;
  if (rule.maxMinutes !== null && ctx.minutes > rule.maxMinutes) return false;
  return true;
}

/** 具體程度分數：假別 > 部門 > 區間。位元權重確保高階條件永遠優先。 */
export function specificity(rule: RuleSpec): number {
  return (
    (rule.leaveTypeId !== null ? 4 : 0) +
    (rule.departmentId !== null ? 2 : 0) +
    (rule.minMinutes !== null || rule.maxMinutes !== null ? 1 : 0)
  );
}

/** 選出唯一適用的規則。無任何規則適用時回傳 null（正常情況下預設規則保底）。 */
export function pickRule(rules: RuleSpec[], ctx: MatchContext): RuleSpec | null {
  const candidates = rules.filter((r) => ruleApplies(r, ctx));
  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    const bySpecificity = specificity(b) - specificity(a);
    if (bySpecificity !== 0) return bySpecificity;
    return b.createdAt.getTime() - a.createdAt.getTime();
  });
  return candidates[0] ?? null;
}
