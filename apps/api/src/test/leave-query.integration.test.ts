import { ErrorCode } from '@ams/shared';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from './app-fixture';
import { closeTestPrisma, resetDatabase } from './db';
import { buildLeaveOrg } from './leave-fixture';

const t = createTestApp();
const { app, prisma, env } = t;
const FUTURE = '2027-03-01';

async function pendingLeave(org: Awaited<ReturnType<typeof buildLeaveOrg>>, cookies: string) {
  const res = await request(app).post('/api/leaves').set('Cookie', cookies).send({
    leaveTypeId: org.annual.id,
    unit: 'full_day',
    startDate: FUTURE,
    reason: '請假',
  });
  return res.body.request.id as string;
}

beforeEach(async () => {
  await resetDatabase(prisma);
});

afterAll(async () => {
  await closeTestPrisma();
});

describe('請假單查詢', () => {
  it('詳情含完整簽核歷程', async () => {
    const org = await buildLeaveOrg(t);
    const cookies = await org.login(org.staff);
    const id = await pendingLeave(org, cookies);

    const res = await request(app)
      .get('/api/leaves/' + id)
      .set('Cookie', cookies);
    expect(res.status).toBe(200);
    expect(res.body.approvalHistory).toHaveLength(1);
    expect(res.body.approvalHistory[0].approverName).toBe('經理');
    expect(res.body.approvalHistory[0].status).toBe('pending');
  });

  it('主管可查看下屬假單，無關者不可', async () => {
    const org = await buildLeaveOrg(t);
    const id = await pendingLeave(org, await org.login(org.staff));

    await request(app)
      .get('/api/leaves/' + id)
      .set('Cookie', await org.login(org.director))
      .expect(200);
    const denied = await request(app)
      .get('/api/leaves/' + id)
      .set('Cookie', await org.login(org.colleague));
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe(ErrorCode.FORBIDDEN);
  });

  it('清單套用可視範圍與狀態篩選', async () => {
    const org = await buildLeaveOrg(t);
    const staffCookies = await org.login(org.staff);
    await pendingLeave(org, staffCookies);

    const mine = await request(app)
      .get('/api/leaves')
      .query({ status: 'pending' })
      .set('Cookie', staffCookies);
    expect(mine.body.total).toBe(1);

    const managerView = await request(app)
      .get('/api/leaves')
      .set('Cookie', await org.login(org.manager));
    expect(managerView.body.total).toBe(1);

    const outsider = await request(app)
      .get('/api/leaves')
      .set('Cookie', await org.login(org.colleague));
    expect(outsider.body.total).toBe(0);
  });
});

describe('附件', () => {
  it('上傳後可由本人與主管下載，無關者不可', async () => {
    const org = await buildLeaveOrg(t);
    const staffCookies = await org.login(org.staff);

    const upload = await request(app)
      .post('/api/attachments')
      .set('Cookie', staffCookies)
      .attach('file', Buffer.from('%PDF-1.4 fake'), {
        filename: '診斷證明.pdf',
        contentType: 'application/pdf',
      });
    expect(upload.status).toBe(201);
    const id = upload.body.attachment.id;
    expect(upload.body.attachment.fileName).toBe('診斷證明.pdf');

    // 實體檔案以隨機識別碼命名
    const stored = await prisma.attachment.findUniqueOrThrow({ where: { id } });
    expect(stored.storedName).not.toContain('診斷');

    await request(app)
      .get('/api/attachments/' + id)
      .set('Cookie', staffCookies)
      .expect(200);
    await request(app)
      .get('/api/attachments/' + id)
      .set('Cookie', await org.login(org.manager))
      .expect(200);
    await request(app)
      .get('/api/attachments/' + id)
      .set('Cookie', await org.login(org.admin))
      .expect(200);

    const denied = await request(app)
      .get('/api/attachments/' + id)
      .set('Cookie', await org.login(org.colleague));
    expect(denied.status).toBe(403);
  });

  it('超出大小上限被拒', async () => {
    const org = await buildLeaveOrg(t);
    const cookies = await org.login(org.staff);
    const res = await request(app)
      .post('/api/attachments')
      .set('Cookie', cookies)
      .attach('file', Buffer.alloc(env.UPLOAD_MAX_BYTES + 1, 1), {
        filename: 'big.pdf',
        contentType: 'application/pdf',
      });
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe(ErrorCode.ATTACHMENT_TOO_LARGE);
  });

  it('不允許的類型被拒', async () => {
    const org = await buildLeaveOrg(t);
    const cookies = await org.login(org.staff);
    const res = await request(app)
      .post('/api/attachments')
      .set('Cookie', cookies)
      .attach('file', Buffer.from('MZ'), {
        filename: 'evil.exe',
        contentType: 'application/x-msdownload',
      });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ErrorCode.ATTACHMENT_TYPE_NOT_ALLOWED);
  });

  it('需附件的假別附上附件後可送出', async () => {
    const org = await buildLeaveOrg(t);
    const cookies = await org.login(org.staff);
    const upload = await request(app)
      .post('/api/attachments')
      .set('Cookie', cookies)
      .attach('file', Buffer.from('x'), { filename: 'proof.png', contentType: 'image/png' });

    const res = await request(app).post('/api/leaves').set('Cookie', cookies).send({
      leaveTypeId: org.sick.id,
      unit: 'full_day',
      startDate: FUTURE,
      reason: '看診',
      attachmentId: upload.body.attachment.id,
    });
    expect(res.status).toBe(201);
    expect(res.body.request.attachmentFileName).toBe('proof.png');
  });
});
