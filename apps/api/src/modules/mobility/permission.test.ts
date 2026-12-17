import { Role } from '@ams/shared';
import { describe, expect, it } from 'vitest';
import { canViewCase, coordinatePermission } from './permission';

const COORDINATOR = { userId: 'coord', role: Role.EMPLOYEE };
const JP = new Set(['JP']);
const NONE = new Set<string>();

const jpCase = (assigneeId = 'someone') => ({ hostCountry: 'JP', assigneeId });
const inCase = (assigneeId = 'someone') => ({ hostCountry: 'IN', assigneeId });

describe('canViewCase', () => {
  it('承辦人可檢視授權國家的案件', () => {
    expect(canViewCase(COORDINATOR, JP, jpCase())).toBe(true);
  });

  it('承辦人不可檢視他國案件', () => {
    expect(canViewCase(COORDINATOR, JP, inCase())).toBe(false);
  });

  it('外派者本人可檢視自己的案件，即使沒有任何承辦權限', () => {
    expect(canViewCase(COORDINATOR, NONE, inCase('coord'))).toBe(true);
  });

  it('沒有權限、也不是本人時不可檢視', () => {
    expect(canViewCase(COORDINATOR, NONE, jpCase())).toBe(false);
  });
});

describe('coordinatePermission', () => {
  it('承辦人可處理授權國家他人的案件', () => {
    expect(coordinatePermission(COORDINATOR, JP, jpCase())).toBe('ok');
  });

  it('承辦人處理他國案件為權限不足', () => {
    expect(coordinatePermission(COORDINATOR, JP, inCase())).toBe('forbidden');
  });

  it('承辦人處理自己的案件回報 self，管理者亦同', () => {
    expect(coordinatePermission(COORDINATOR, JP, jpCase('coord'))).toBe('self');
    const admin = { userId: 'admin', role: Role.ADMIN };
    expect(coordinatePermission(admin, new Set(['JP', 'IN']), jpCase('admin'))).toBe('self');
  });

  it('沒有承辦權限的外派者想做承辦操作時是一般的權限不足', () => {
    expect(coordinatePermission(COORDINATOR, NONE, jpCase('coord'))).toBe('forbidden');
  });
});
