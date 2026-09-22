import { describe, expect, it } from 'vitest';
import { resolveApproverChain, type ChainUser } from './approver-resolution';
import { pickRule, specificity, type RuleSpec } from './rule-matching';

const rule = (o: Partial<RuleSpec> & { id: string }): RuleSpec => ({
  requestType: 'leave',
  leaveTypeId: null,
  departmentId: null,
  minMinutes: null,
  maxMinutes: null,
  requiredSteps: 1,
  isDefault: false,
  createdAt: new Date('2026-01-01'),
  ...o,
});

const ANNUAL = 'annual-id';
const DEPT = 'dept-id';

describe('規則匹配', () => {
  it('只有預設規則時採用預設', () => {
    const rules = [rule({ id: 'default', isDefault: true })];
    expect(
      pickRule(rules, {
        requestType: 'leave',
        leaveTypeId: ANNUAL,
        departmentId: null,
        minutes: 480,
      })?.id,
    ).toBe('default');
  });

  it('指定假別的規則比通用規則具體', () => {
    const rules = [
      rule({ id: 'default', isDefault: true }),
      rule({ id: 'annual', leaveTypeId: ANNUAL, requiredSteps: 2 }),
    ];
    expect(
      pickRule(rules, {
        requestType: 'leave',
        leaveTypeId: ANNUAL,
        departmentId: null,
        minutes: 480,
      })?.id,
    ).toBe('annual');
  });

  it('假別不符的規則不適用', () => {
    const rules = [
      rule({ id: 'default', isDefault: true }),
      rule({ id: 'sick', leaveTypeId: 'sick-id' }),
    ];
    expect(
      pickRule(rules, {
        requestType: 'leave',
        leaveTypeId: ANNUAL,
        departmentId: null,
        minutes: 480,
      })?.id,
    ).toBe('default');
  });

  it('依天數區間分級：3 天以下 1 關、超過 3 天 2 關', () => {
    const rules = [
      rule({ id: 'default', isDefault: true, requiredSteps: 1 }),
      rule({ id: 'long', leaveTypeId: ANNUAL, minMinutes: 1441, requiredSteps: 2 }),
    ];
    const ctx = { requestType: 'leave', leaveTypeId: ANNUAL, departmentId: null };
    expect(pickRule(rules, { ...ctx, minutes: 1440 })?.requiredSteps).toBe(1);
    expect(pickRule(rules, { ...ctx, minutes: 2400 })?.requiredSteps).toBe(2);
  });

  it('假別優先於部門，部門優先於區間', () => {
    expect(specificity(rule({ id: 'a', leaveTypeId: ANNUAL }))).toBeGreaterThan(
      specificity(rule({ id: 'b', departmentId: DEPT, minMinutes: 1 })),
    );
    expect(specificity(rule({ id: 'c', departmentId: DEPT }))).toBeGreaterThan(
      specificity(rule({ id: 'd', minMinutes: 1 })),
    );
  });

  it('具體程度相同時採用建立時間較晚者', () => {
    const rules = [
      rule({ id: 'old', leaveTypeId: ANNUAL, createdAt: new Date('2025-01-01') }),
      rule({ id: 'new', leaveTypeId: ANNUAL, createdAt: new Date('2026-01-01') }),
    ];
    expect(
      pickRule(rules, { requestType: 'leave', leaveTypeId: ANNUAL, departmentId: null, minutes: 1 })
        ?.id,
    ).toBe('new');
  });

  it('單據類型不同的規則不適用', () => {
    const rules = [rule({ id: 'ot', requestType: 'overtime', isDefault: true })];
    expect(
      pickRule(rules, { requestType: 'leave', leaveTypeId: null, departmentId: null, minutes: 1 }),
    ).toBeNull();
  });
});

describe('簽核人推導', () => {
  const users: ChainUser[] = [
    { id: 'ceo', managerId: null, status: 'active', role: 'admin' },
    { id: 'director', managerId: 'ceo', status: 'active', role: 'employee' },
    { id: 'manager', managerId: 'director', status: 'active', role: 'employee' },
    { id: 'staff', managerId: 'manager', status: 'active', role: 'employee' },
    { id: 'suspended-mgr', managerId: 'director', status: 'suspended', role: 'employee' },
    { id: 'orphan', managerId: 'suspended-mgr', status: 'active', role: 'employee' },
    { id: 'lonely', managerId: null, status: 'active', role: 'employee' },
  ];
  const lookup = (id: string) => users.find((u) => u.id === id);
  const admins = ['ceo'];

  it('兩關：直屬主管與其上一層', () => {
    expect(resolveApproverChain('staff', 2, lookup, admins)).toEqual(['manager', 'director']);
  });

  it('跳過已停用的主管往上取', () => {
    expect(resolveApproverChain('orphan', 1, lookup, admins)).toEqual(['director']);
  });

  it('層級不足時以最上層在職管理者補足', () => {
    expect(resolveApproverChain('director', 2, lookup, admins)).toEqual(['ceo']);
    // director 的鏈只有 ceo 一層；補足時 ceo 已在鏈上，不重複
    expect(resolveApproverChain('lonely', 1, lookup, admins)).toEqual(['ceo']);
  });

  it('申請人本身不會成為簽核人', () => {
    // ceo 自己送單：鏈上無人，補足時排除自己
    expect(resolveApproverChain('ceo', 1, lookup, admins)).toEqual([]);
  });

  it('同一人不重複出現', () => {
    const cyclic: ChainUser[] = [
      { id: 'a', managerId: 'b', status: 'active', role: 'employee' },
      { id: 'b', managerId: 'a', status: 'active', role: 'employee' },
    ];
    const result = resolveApproverChain('a', 3, (id) => cyclic.find((u) => u.id === id), ['ceo']);
    expect(result).toEqual(['b', 'ceo']);
    expect(new Set(result).size).toBe(result.length);
  });

  it('無可用簽核人時回傳空陣列', () => {
    expect(resolveApproverChain('lonely', 1, lookup, [])).toEqual([]);
  });
});
