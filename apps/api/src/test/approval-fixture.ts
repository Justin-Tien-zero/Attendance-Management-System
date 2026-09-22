import request from 'supertest';
import type { TestApp } from './app-fixture';
import { buildLeaveOrg, taipei } from './leave-fixture';

/** 在 leave-fixture 之上提供送單與取關卡的輔助。 */
export async function buildApprovalOrg(t: TestApp) {
  const org = await buildLeaveOrg(t);
  const { app, prisma } = t;

  /** staff 送一張特休（預設一天；跨三天以上會展開兩關）。 */
  async function submitLeave(days = 1, extra: Record<string, unknown> = {}) {
    const cookies = await org.login(org.staff);
    const start = '2027-03-01';
    const endDate = new Date(Date.UTC(2027, 2, 1 + days - 1)).toISOString().slice(0, 10);
    const res = await request(app)
      .post('/api/leaves')
      .set('Cookie', cookies)
      .send({
        leaveTypeId: org.annual.id,
        unit: 'full_day',
        startDate: start,
        // 單日不帶 endDate，讓呼叫端只覆寫 startDate 也能成立
        ...(days > 1 ? { endDate } : {}),
        reason: '請假',
        ...(days > 1 ? { deputyId: org.colleague.id } : {}),
        ...extra,
      });
    if (res.status !== 201) throw new Error('送單失敗: ' + JSON.stringify(res.body));
    return res.body.request.id as string;
  }

  /** staff 送一張加班單。 */
  async function submitOvertime(compensationType = 'comp_off') {
    const cookies = await org.login(org.staff);
    const date = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
    const res = await request(app)
      .post('/api/overtimes')
      .set('Cookie', cookies)
      .send({
        startAt: taipei(date, '18:30').toISOString(),
        endAt: taipei(date, '21:30').toISOString(),
        reason: '趕專案',
        compensationType,
      });
    if (res.status !== 201) throw new Error('送單失敗: ' + JSON.stringify(res.body));
    return res.body.request.id as string;
  }

  async function stepOf(requestId: string, order: number) {
    return prisma.approvalStep.findFirstOrThrow({ where: { requestId, stepOrder: order } });
  }

  const approve = (stepId: string, cookies: string, body: Record<string, unknown> = {}) =>
    request(app)
      .post('/api/approvals/steps/' + stepId + '/approve')
      .set('Cookie', cookies)
      .send(body);
  const reject = (stepId: string, cookies: string, body: Record<string, unknown> = {}) =>
    request(app)
      .post('/api/approvals/steps/' + stepId + '/reject')
      .set('Cookie', cookies)
      .send(body);
  const pending = (cookies: string, q: Record<string, unknown> = {}) =>
    request(app).get('/api/approvals/pending').query(q).set('Cookie', cookies);

  return { ...org, submitLeave, submitOvertime, stepOf, approve, reject, pending };
}
