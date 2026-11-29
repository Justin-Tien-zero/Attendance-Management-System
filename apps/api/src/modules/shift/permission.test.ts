import { Role, UserStatus } from '@ams/shared';
import { describe, expect, it } from 'vitest';
import { shiftPermissionFor } from './permission';

const assistant = { userId: 'assistant', role: Role.EMPLOYEE };
const admin = { userId: 'admin', role: Role.ADMIN };
const editable = new Set(['line-1']);

const member = (
  overrides: Partial<{ id: string; status: string; departmentId: string | null }>,
) => ({
  id: 'member',
  status: UserStatus.ACTIVE,
  departmentId: 'line-1',
  ...overrides,
});

describe('shiftPermissionFor', () => {
  it('授權部門的在職成員可調整', () => {
    expect(shiftPermissionFor(assistant, editable, member({}))).toBe('ok');
  });

  it('授權範圍外的成員不可調整', () => {
    expect(shiftPermissionFor(assistant, editable, member({ departmentId: 'line-2' }))).toBe(
      'forbidden',
    );
  });

  it('未指派部門的成員不可調整', () => {
    expect(shiftPermissionFor(assistant, editable, member({ departmentId: null }))).toBe(
      'forbidden',
    );
  });

  it('沒有任何授權者不可調整任何人', () => {
    expect(shiftPermissionFor(assistant, new Set(), member({}))).toBe('forbidden');
  });

  it('被授權者不可調整自己，即使自己隸屬授權部門', () => {
    expect(shiftPermissionFor(assistant, editable, member({ id: 'assistant' }))).toBe('self');
  });

  it('沒有任何授權者調整自己時為權限不足，而非「不可調整自己」', () => {
    expect(shiftPermissionFor(assistant, new Set(), member({ id: 'assistant' }))).toBe('forbidden');
  });

  it('管理者可調整任何在職者，包含自己', () => {
    expect(shiftPermissionFor(admin, new Set(), member({ departmentId: 'line-9' }))).toBe('ok');
    expect(shiftPermissionFor(admin, new Set(), member({ id: 'admin' }))).toBe('ok');
  });

  it('非在職者一律不可調整', () => {
    expect(shiftPermissionFor(admin, new Set(), member({ status: UserStatus.RESIGNED }))).toBe(
      'forbidden',
    );
    expect(shiftPermissionFor(assistant, editable, member({ status: UserStatus.SUSPENDED }))).toBe(
      'forbidden',
    );
  });
});
