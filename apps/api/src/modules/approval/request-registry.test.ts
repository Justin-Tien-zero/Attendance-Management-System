import { RequestType } from '@ams/shared';
import { describe, expect, it, vi } from 'vitest';
import { assertNever } from '../../lib/exhaustive';
import type { PrismaTransaction } from '../../lib/prisma';
import { closeRequest, loadRequestCore, parseRequestType } from './request-registry';

/** 以最小的假物件模擬交易，只關心呼叫到哪一張表。 */
function fakeTx() {
  const calls: string[] = [];
  const table = (name: string) => ({
    findUnique: vi.fn(async () => {
      calls.push(name + '.findUnique');
      return { id: 'r1', userId: 'u1', status: 'pending' };
    }),
    update: vi.fn(async () => {
      calls.push(name + '.update');
      return {};
    }),
  });
  return {
    calls,
    tx: {
      leaveRequest: table('leaveRequest'),
      overtimeRequest: table('overtimeRequest'),
      missingPunchRequest: table('missingPunchRequest'),
    } as unknown as PrismaTransaction,
  };
}

describe('assertNever', () => {
  it('遇到未涵蓋的值時拋錯', () => {
    expect(() => assertNever('unexpected' as never, 'requestType')).toThrow(/requestType/);
  });
});

describe('loadRequestCore', () => {
  it('每種單據類型各自查詢對應的資料表', async () => {
    for (const [type, expected] of [
      [RequestType.LEAVE, 'leaveRequest.findUnique'],
      [RequestType.OVERTIME, 'overtimeRequest.findUnique'],
      [RequestType.MISSING_PUNCH, 'missingPunchRequest.findUnique'],
    ] as const) {
      const { tx, calls } = fakeTx();
      await loadRequestCore(tx, type, 'r1');
      expect(calls).toEqual([expected]);
    }
  });

  it('補卡單 MUST NOT 落到請假或加班的資料表', async () => {
    const { tx, calls } = fakeTx();
    await loadRequestCore(tx, RequestType.MISSING_PUNCH, 'r1');
    expect(calls.some((c) => c.startsWith('overtimeRequest'))).toBe(false);
    expect(calls.some((c) => c.startsWith('leaveRequest'))).toBe(false);
  });

  it('未知的單據類型拋錯而非靜默走進其他分支', async () => {
    const { tx } = fakeTx();
    await expect(loadRequestCore(tx, 'unknown' as RequestType, 'r1')).rejects.toThrow(
      /requestType/,
    );
  });
});

describe('closeRequest', () => {
  it('每種單據類型各自更新對應的資料表', async () => {
    const data = { status: 'rejected', closedAt: new Date() };
    for (const [type, expected] of [
      [RequestType.LEAVE, 'leaveRequest.update'],
      [RequestType.OVERTIME, 'overtimeRequest.update'],
      [RequestType.MISSING_PUNCH, 'missingPunchRequest.update'],
    ] as const) {
      const { tx, calls } = fakeTx();
      await closeRequest(tx, type, 'r1', data);
      expect(calls).toEqual([expected]);
    }
  });
});

describe('parseRequestType', () => {
  it('接受三種已知類型', () => {
    expect(parseRequestType('leave')).toBe(RequestType.LEAVE);
    expect(parseRequestType('overtime')).toBe(RequestType.OVERTIME);
    expect(parseRequestType('missing_punch')).toBe(RequestType.MISSING_PUNCH);
  });

  it('拒絕未知的值', () => {
    expect(() => parseRequestType('expense')).toThrow();
  });
});
