import { describe, expect, it } from 'vitest';
import { findTransitionViolation, transitionKey, type DayShift } from './transition';

const A = { id: 'a', code: 'A' };
const B = { id: 'b', code: 'B' };
const C = { id: 'c', code: 'C' };
const G = { id: 'g', code: 'G' };
const G1 = { id: 'g1', code: 'G1' };

const forbidden = new Set([
  transitionKey(C.id, A.id),
  transitionKey(C.id, G.id),
  transitionKey(C.id, G1.id),
]);

/** 2026-12-07（週一）起，依序指定每日的班別；null 表示非工作日。 */
function days(...shifts: ({ id: string; code: string } | null)[]): DayShift[] {
  return shifts.map((s, i) => ({
    date: `2026-12-${String(7 + i).padStart(2, '0')}`,
    isWorkingDay: s !== null,
    scheduleId: s?.id ?? G.id,
    code: s?.code ?? 'G',
  }));
}

const all = (list: DayShift[]) => new Set(list.map((d) => d.date));

describe('findTransitionViolation', () => {
  it.each([
    ['A', A],
    ['G', G],
    ['G1', G1],
  ])('C 班隔天接 %s 班為違規，回報隔日與兩個代碼', (code, next) => {
    const list = days(C, next);
    expect(findTransitionViolation(list, forbidden, all(list))).toEqual({
      date: '2026-12-08',
      fromCode: 'C',
      toCode: code,
    });
  });

  it('C 班隔天接 B 班或 C 班允許', () => {
    expect(findTransitionViolation(days(C, B), forbidden, all(days(C, B)))).toBeNull();
    expect(findTransitionViolation(days(C, C), forbidden, all(days(C, C)))).toBeNull();
  });

  it('反方向（A 班隔天接 C 班）不受限', () => {
    expect(findTransitionViolation(days(A, C), forbidden, all(days(A, C)))).toBeNull();
  });

  it('中間隔著非工作日時不檢核', () => {
    const list = days(C, null, null, A);
    expect(findTransitionViolation(list, forbidden, all(list))).toBeNull();
  });

  it('日期不相鄰（資料有缺口）時不檢核', () => {
    const list = [days(C)[0]!, { ...days(A)[0]!, date: '2026-12-09' }];
    expect(findTransitionViolation(list, forbidden, all(list))).toBeNull();
  });

  it('只回報第一筆違規', () => {
    const list = days(C, A, C, G);
    expect(findTransitionViolation(list, forbidden, all(list))?.date).toBe('2026-12-08');
  });

  it('未被本次觸及的既有違規不擋下', () => {
    // 週一 C、週二 A 是既有狀態；本次只改週四
    const list = days(C, A, G, B);
    expect(findTransitionViolation(list, forbidden, new Set(['2026-12-10']))).toBeNull();
  });

  it('本次改的是前一日也要檢核', () => {
    // 週二原本就是 G；本次把週一改成 C
    const list = days(C, G);
    expect(findTransitionViolation(list, forbidden, new Set(['2026-12-07']))).toEqual({
      date: '2026-12-08',
      fromCode: 'C',
      toCode: 'G',
    });
  });

  it('輸入順序不影響結果', () => {
    const list = days(C, A).reverse();
    expect(findTransitionViolation(list, forbidden, all(list))?.date).toBe('2026-12-08');
  });
});
