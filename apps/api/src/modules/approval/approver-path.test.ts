import { describe, expect, it } from 'vitest';
import {
  resolveApproverPathChain,
  type ChainUser,
  type PathDepartment,
} from './approver-resolution';

/**
 * 簽核路徑的解析規則交織在一起（跳過未設主管、跳過停用、跳過申請人本人、
 * 不得重複、長度不足時沿組織階層往上），組合數不小。這裡逐一釘住每一條。
 */

/** 組織：製造廠 → 製造處 → 產線一課，各有主管 m1 / m2 / m3。 */
function org() {
  const departments: Record<string, PathDepartment> = {
    line1: { id: 'line1', parentId: 'mfg', managerId: 'm3' },
    mfg: { id: 'mfg', parentId: 'plant', managerId: 'm2' },
    plant: { id: 'plant', parentId: null, managerId: 'm1' },
    hr: { id: 'hr', parentId: 'plant', managerId: 'hrm' },
    nomanager: { id: 'nomanager', parentId: 'plant', managerId: null },
  };
  const users: Record<string, ChainUser> = {
    emp: { id: 'emp', managerId: 'm3', status: 'active', role: 'employee' },
    m1: { id: 'm1', managerId: null, status: 'active', role: 'admin' },
    m2: { id: 'm2', managerId: 'm1', status: 'active', role: 'employee' },
    m3: { id: 'm3', managerId: 'm2', status: 'active', role: 'employee' },
    hrm: { id: 'hrm', managerId: 'm1', status: 'active', role: 'employee' },
    gone: { id: 'gone', managerId: 'm1', status: 'inactive', role: 'employee' },
  };
  return {
    department: (id: string) => departments[id],
    lookup: (id: string) => users[id],
    departments,
    users,
  };
}

describe('依簽核路徑推導簽核人', () => {
  it('依路徑順序取各部門的主管', () => {
    const { department, lookup } = org();
    expect(resolveApproverPathChain('emp', 2, ['line1', 'mfg'], department, lookup)).toEqual([
      'm3',
      'm2',
    ]);
  });

  it('規則要求的關卡數少於路徑長度時只取前幾關', () => {
    const { department, lookup } = org();
    expect(
      resolveApproverPathChain('emp', 1, ['line1', 'mfg', 'plant'], department, lookup),
    ).toEqual(['m3']);
  });

  it('關卡數多於路徑長度時沿組織階層往上補足', () => {
    const { department, lookup } = org();
    // 路徑只有產線一課，第二關往上取製造處
    expect(resolveApproverPathChain('emp', 2, ['line1'], department, lookup)).toEqual(['m3', 'm2']);
  });

  it('往上補足會持續到足夠或走到根為止', () => {
    const { department, lookup } = org();
    expect(resolveApproverPathChain('emp', 3, ['line1'], department, lookup)).toEqual([
      'm3',
      'm2',
      'm1',
    ]);
  });

  it('走到根仍不足時回傳既有結果，由呼叫端補足', () => {
    const { department, lookup } = org();
    const result = resolveApproverPathChain('emp', 5, ['line1'], department, lookup);
    expect(result).toEqual(['m3', 'm2', 'm1']);
    expect(result.length).toBeLessThan(5);
  });

  it('跳過未設定主管的部門', () => {
    const { department, lookup } = org();
    expect(resolveApproverPathChain('emp', 1, ['nomanager', 'mfg'], department, lookup)).toEqual([
      'm2',
    ]);
  });

  it('跳過主管已停用的部門', () => {
    const { department, lookup, departments } = org();
    departments.line1!.managerId = 'gone';
    expect(resolveApproverPathChain('emp', 1, ['line1', 'mfg'], department, lookup)).toEqual([
      'm2',
    ]);
  });

  it('跳過主管即為申請人本人的部門', () => {
    const { department, lookup } = org();
    // 申請人 m3 本身是產線一課的主管
    expect(resolveApproverPathChain('m3', 1, ['line1', 'mfg'], department, lookup)).toEqual(['m2']);
  });

  it('同一人不得出現在多個關卡，缺口沿組織階層往上補足', () => {
    const { department, lookup, departments } = org();
    // 人資部與製造處同一位主管：第二關因重複被跳過
    departments.hr!.managerId = 'm2';
    const result = resolveApproverPathChain('emp', 2, ['mfg', 'hr'], department, lookup);
    // 重複的人只出現一次
    expect(new Set(result).size).toBe(result.length);
    expect(result.filter((id) => id === 'm2')).toHaveLength(1);
    // 但關卡數仍補足到規則要求的 2 關——與管理鏈版本「補足到 requiredSteps」的行為一致
    expect(result).toEqual(['m2', 'm1']);
  });

  it('路徑為空時回傳空陣列，由呼叫端改走回退', () => {
    const { department, lookup } = org();
    expect(resolveApproverPathChain('emp', 2, [], department, lookup)).toEqual([]);
  });

  it('路徑上所有部門皆無可用主管時回傳空陣列', () => {
    const { department, lookup, departments } = org();
    departments.line1!.managerId = null;
    departments.nomanager!.parentId = null;
    expect(resolveApproverPathChain('emp', 1, ['nomanager'], department, lookup)).toEqual([]);
  });

  it('路徑引用不存在的部門時跳過該關', () => {
    const { department, lookup } = org();
    expect(resolveApproverPathChain('emp', 1, ['ghost', 'mfg'], department, lookup)).toEqual([
      'm2',
    ]);
  });

  it('所需關卡數為 0 時不取任何人', () => {
    const { department, lookup } = org();
    expect(resolveApproverPathChain('emp', 0, ['line1', 'mfg'], department, lookup)).toEqual([]);
  });
});
