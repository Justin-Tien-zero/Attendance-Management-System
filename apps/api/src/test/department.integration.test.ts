import { ErrorCode } from '@ams/shared';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { hashPassword } from '../lib/password';
import { cookieHeader, createTestApp } from './app-fixture';
import { closeTestPrisma, resetDatabase } from './db';
import { createDepartment, createUser, createWorkSchedule } from './factories';

const { app, prisma } = createTestApp();
const PASSWORD = 'Passw0rd';

async function loginAs(role: 'admin' | 'employee') {
  const schedule = await createWorkSchedule(prisma);
  const user = await createUser(prisma, { role, workScheduleId: schedule.id });
  await prisma.user.update({
    where: { id: user.id },
    data: { passwordHash: await hashPassword(PASSWORD) },
  });
  const res = await request(app)
    .post('/api/auth/login')
    .send({ email: user.email, password: PASSWORD });
  return { user, cookies: cookieHeader(res.headers) };
}

beforeEach(async () => {
  await resetDatabase(prisma);
});

afterAll(async () => {
  await closeTestPrisma();
});

describe('部門建立與階層', () => {
  it('管理者可建立部門', async () => {
    const { cookies } = await loginAs('admin');

    const res = await request(app)
      .post('/api/departments')
      .set('Cookie', cookies)
      .send({ name: '技術部' });

    expect(res.status).toBe(201);
    expect(res.body.department.name).toBe('技術部');
    expect(res.body.department.parentId).toBeNull();
  });

  it('可建立子部門並在樹狀結構中呈現', async () => {
    const { cookies } = await loginAs('admin');

    const parent = await request(app)
      .post('/api/departments')
      .set('Cookie', cookies)
      .send({ name: '技術部' });

    await request(app)
      .post('/api/departments')
      .set('Cookie', cookies)
      .send({ name: '後端組', parentId: parent.body.department.id })
      .expect(201);

    const tree = await request(app).get('/api/departments').set('Cookie', cookies);
    const root = tree.body.items.find((d: { name: string }) => d.name === '技術部');
    expect(root.children).toHaveLength(1);
    expect(root.children[0].name).toBe('後端組');
  });

  it('指定不存在的上層部門時回傳找不到', async () => {
    const { cookies } = await loginAs('admin');

    const res = await request(app)
      .post('/api/departments')
      .set('Cookie', cookies)
      .send({ name: '孤兒部門', parentId: '11111111-1111-4111-8111-111111111111' });

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe(ErrorCode.NOT_FOUND);
  });

  it('一般使用者可讀取部門樹但不可建立', async () => {
    const { cookies } = await loginAs('employee');

    await request(app).get('/api/departments').set('Cookie', cookies).expect(200);

    const res = await request(app)
      .post('/api/departments')
      .set('Cookie', cookies)
      .send({ name: '未授權' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe(ErrorCode.FORBIDDEN);
  });

  it('部門樹包含在職成員人數，離職者不計入', async () => {
    const { cookies } = await loginAs('admin');
    const dept = await createDepartment(prisma, { name: '業務部' });
    const schedule = await createWorkSchedule(prisma);
    await createUser(prisma, { departmentId: dept.id, workScheduleId: schedule.id });
    await createUser(prisma, {
      departmentId: dept.id,
      workScheduleId: schedule.id,
      status: 'resigned',
    });

    const tree = await request(app).get('/api/departments').set('Cookie', cookies);
    const node = tree.body.items.find((d: { name: string }) => d.name === '業務部');
    expect(node.memberCount).toBe(1);
  });
});

describe('部門階層環路防護', () => {
  it('將部門的上層設為自身時被拒', async () => {
    const { cookies } = await loginAs('admin');
    const dept = await createDepartment(prisma);

    const res = await request(app)
      .patch('/api/departments/' + dept.id)
      .set('Cookie', cookies)
      .send({ parentId: dept.id });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ErrorCode.DEPARTMENT_CYCLE);
  });

  it('將部門的上層設為自身的子部門時被拒', async () => {
    const { cookies } = await loginAs('admin');
    const parent = await createDepartment(prisma, { name: '技術部' });
    const child = await createDepartment(prisma, { name: '後端組', parentId: parent.id });

    const res = await request(app)
      .patch('/api/departments/' + parent.id)
      .set('Cookie', cookies)
      .send({ parentId: child.id });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ErrorCode.DEPARTMENT_CYCLE);
  });

  it('將部門的上層設為更深層的後代時同樣被拒', async () => {
    const { cookies } = await loginAs('admin');
    const a = await createDepartment(prisma, { name: 'A' });
    const b = await createDepartment(prisma, { name: 'B', parentId: a.id });
    const c = await createDepartment(prisma, { name: 'C', parentId: b.id });

    const res = await request(app)
      .patch('/api/departments/' + a.id)
      .set('Cookie', cookies)
      .send({ parentId: c.id });

    expect(res.body.error.code).toBe(ErrorCode.DEPARTMENT_CYCLE);
  });

  it('合法的上層變更可成功', async () => {
    const { cookies } = await loginAs('admin');
    const a = await createDepartment(prisma, { name: 'A' });
    const b = await createDepartment(prisma, { name: 'B' });

    const res = await request(app)
      .patch('/api/departments/' + b.id)
      .set('Cookie', cookies)
      .send({ parentId: a.id });

    expect(res.status).toBe(200);
    expect(res.body.department.parentId).toBe(a.id);
  });
});

describe('部門停用與刪除限制', () => {
  it('仍有在職成員的部門不可刪除', async () => {
    const { cookies } = await loginAs('admin');
    const dept = await createDepartment(prisma);
    const schedule = await createWorkSchedule(prisma);
    await createUser(prisma, { departmentId: dept.id, workScheduleId: schedule.id });

    const res = await request(app)
      .delete('/api/departments/' + dept.id)
      .set('Cookie', cookies);

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe(ErrorCode.DEPARTMENT_HAS_MEMBERS);
    expect(res.body.error.params.memberCount).toBe(1);
  });

  it('仍有子部門的部門不可刪除', async () => {
    const { cookies } = await loginAs('admin');
    const parent = await createDepartment(prisma);
    await createDepartment(prisma, { parentId: parent.id });

    const res = await request(app)
      .delete('/api/departments/' + parent.id)
      .set('Cookie', cookies);

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe(ErrorCode.DEPARTMENT_HAS_CHILDREN);
  });

  it('無成員也無子部門的部門可刪除', async () => {
    const { cookies } = await loginAs('admin');
    const dept = await createDepartment(prisma);

    await request(app)
      .delete('/api/departments/' + dept.id)
      .set('Cookie', cookies)
      .expect(204);
    expect(await prisma.department.count({ where: { id: dept.id } })).toBe(0);
  });

  it('已離職的成員不阻擋刪除', async () => {
    const { cookies } = await loginAs('admin');
    const dept = await createDepartment(prisma);
    const schedule = await createWorkSchedule(prisma);
    await createUser(prisma, {
      departmentId: dept.id,
      workScheduleId: schedule.id,
      status: 'resigned',
    });

    await request(app)
      .delete('/api/departments/' + dept.id)
      .set('Cookie', cookies)
      .expect(204);
  });

  it('停用的部門不出現在預設的部門樹中', async () => {
    const { cookies } = await loginAs('admin');
    const dept = await createDepartment(prisma, { name: '裁撤部門' });

    await request(app)
      .patch('/api/departments/' + dept.id)
      .set('Cookie', cookies)
      .send({ isActive: false })
      .expect(200);

    const active = await request(app).get('/api/departments').set('Cookie', cookies);
    expect(active.body.items.find((d: { name: string }) => d.name === '裁撤部門')).toBeUndefined();

    const all = await request(app)
      .get('/api/departments')
      .query({ includeInactive: true })
      .set('Cookie', cookies);
    expect(all.body.items.find((d: { name: string }) => d.name === '裁撤部門')).toBeDefined();

    // 明寫 false 必須與不帶參數一致。查詢字串送來的是字串，
    // 而 Boolean('false') 是 true——漏掉這一條，停用的部門會從「被排除」變成「全都回來」
    const explicitFalse = await request(app)
      .get('/api/departments')
      .query({ includeInactive: false })
      .set('Cookie', cookies);
    expect(
      explicitFalse.body.items.find((d: { name: string }) => d.name === '裁撤部門'),
    ).toBeUndefined();
  });
});
