import { ErrorCode } from '@ams/shared';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { resolveApprovers } from '../modules/approval/approver-resolution';
import { getDepartmentTree } from '../modules/departments/department.service';
import { hashPassword } from '../lib/password';
import { cookieHeader, createTestApp } from './app-fixture';
import { closeTestPrisma, resetDatabase } from './db';
import { createDepartment, createUser, createWorkSchedule } from './factories';

const { app, prisma } = createTestApp();
const PASSWORD = 'Passw0rd';

beforeEach(async () => {
  await resetDatabase(prisma);
});

afterAll(async () => {
  await closeTestPrisma();
});

async function adminCookies() {
  const schedule = await createWorkSchedule(prisma);
  const admin = await createUser(prisma, { role: 'admin', workScheduleId: schedule.id });
  await prisma.user.update({
    where: { id: admin.id },
    data: { passwordHash: await hashPassword(PASSWORD) },
  });
  const res = await request(app)
    .post('/api/auth/login')
    .send({ email: admin.email, password: PASSWORD });
  return { admin, schedule, cookies: cookieHeader(res.headers) };
}

describe('部門主管', () => {
  it('可指定在職使用者為主管，不要求隸屬該部門', async () => {
    const { schedule, cookies } = await adminCookies();
    const dept = await createDepartment(prisma, { name: '產線一課' });
    // 刻意隸屬於別的部門
    const other = await createDepartment(prisma, { name: '人資部' });
    const user = await createUser(prisma, { workScheduleId: schedule.id });
    await prisma.user.update({ where: { id: user.id }, data: { departmentId: other.id } });

    const res = await request(app)
      .patch('/api/departments/' + dept.id)
      .set('Cookie', cookies)
      .send({ managerId: user.id });

    expect(res.status).toBe(200);
    expect(res.body.department.managerId).toBe(user.id);
  });

  it('指定已停用的使用者時被拒絕', async () => {
    const { schedule, cookies } = await adminCookies();
    const dept = await createDepartment(prisma, { name: '產線一課' });
    const user = await createUser(prisma, { workScheduleId: schedule.id, status: 'inactive' });

    const res = await request(app)
      .patch('/api/departments/' + dept.id)
      .set('Cookie', cookies)
      .send({ managerId: user.id });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ErrorCode.DEPARTMENT_MANAGER_INACTIVE);
  });
});

describe('部門簽核路徑端點', () => {
  it('設定後讀回相同順序，並附上各關的部門與主管', async () => {
    const { schedule, cookies } = await adminCookies();
    const line = await createDepartment(prisma, { name: '產線一課' });
    const mfg = await createDepartment(prisma, { name: '製造處' });
    const boss = await createUser(prisma, { workScheduleId: schedule.id });
    await prisma.department.update({ where: { id: mfg.id }, data: { managerId: boss.id } });

    const put = await request(app)
      .put('/api/departments/' + line.id + '/approval-path')
      .set('Cookie', cookies)
      .send({ departmentIds: [line.id, mfg.id] });
    expect(put.status).toBe(200);

    const get = await request(app)
      .get('/api/departments/' + line.id + '/approval-path')
      .set('Cookie', cookies);
    expect(
      get.body.steps.map((s: { approverDepartmentId: string }) => s.approverDepartmentId),
    ).toEqual([line.id, mfg.id]);
    expect(get.body.steps[1].approverName).toBe(boss.name);
    // 產線一課未設主管：該關顯示為不可用，展開時會被跳過
    expect(get.body.steps[0].approverId).toBeNull();
  });

  it('重複指定同一部門時被拒絕', async () => {
    const { cookies } = await adminCookies();
    const line = await createDepartment(prisma, { name: '產線一課' });
    const mfg = await createDepartment(prisma, { name: '製造處' });

    const res = await request(app)
      .put('/api/departments/' + line.id + '/approval-path')
      .set('Cookie', cookies)
      .send({ departmentIds: [mfg.id, mfg.id] });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ErrorCode.APPROVAL_PATH_DUPLICATE_DEPARTMENT);
  });

  it('送出空陣列即清除路徑', async () => {
    const { cookies } = await adminCookies();
    const line = await createDepartment(prisma, { name: '產線一課' });
    const mfg = await createDepartment(prisma, { name: '製造處' });

    await request(app)
      .put('/api/departments/' + line.id + '/approval-path')
      .set('Cookie', cookies)
      .send({ departmentIds: [mfg.id] });
    const cleared = await request(app)
      .put('/api/departments/' + line.id + '/approval-path')
      .set('Cookie', cookies)
      .send({ departmentIds: [] });

    expect(cleared.body.steps).toEqual([]);
    expect(await prisma.approvalPathStep.count({ where: { departmentId: line.id } })).toBe(0);
  });

  it('一般使用者不可設定路徑', async () => {
    const schedule = await createWorkSchedule(prisma);
    const user = await createUser(prisma, { workScheduleId: schedule.id });
    await prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: await hashPassword(PASSWORD) },
    });
    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: user.email, password: PASSWORD });
    const dept = await createDepartment(prisma, { name: '產線一課' });

    const res = await request(app)
      .put('/api/departments/' + dept.id + '/approval-path')
      .set('Cookie', cookieHeader(login.headers))
      .send({ departmentIds: [] });
    expect(res.status).toBe(403);
  });
});

describe('員工客製化路徑端點', () => {
  it('設定與移除', async () => {
    const { schedule, cookies } = await adminCookies();
    const dept = await createDepartment(prisma, { name: '總廠' });
    const user = await createUser(prisma, { workScheduleId: schedule.id });

    const put = await request(app)
      .put('/api/users/' + user.id + '/approval-path')
      .set('Cookie', cookies)
      .send({ departmentIds: [dept.id] });
    expect(put.status).toBe(200);
    expect(put.body.steps).toHaveLength(1);

    await request(app)
      .put('/api/users/' + user.id + '/approval-path')
      .set('Cookie', cookies)
      .send({ departmentIds: [] });
    expect(await prisma.approvalPathStep.count({ where: { userId: user.id } })).toBe(0);
  });
});

describe('樹狀搬移', () => {
  it('把父部門移入自己的子部門時被拒絕，結構不變', async () => {
    const { cookies } = await adminCookies();
    const parent = await createDepartment(prisma, { name: '製造處' });
    const child = await createDepartment(prisma, { name: '產線一課', parentId: parent.id });

    const res = await request(app)
      .patch('/api/departments/' + parent.id)
      .set('Cookie', cookies)
      .send({ parentId: child.id });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ErrorCode.DEPARTMENT_CYCLE);
    const after = await prisma.department.findUniqueOrThrow({ where: { id: parent.id } });
    expect(after.parentId).toBeNull();
  });
});

describe('查詢次數', () => {
  /** 以 client extension 攔截所有操作來計數，與儀表板的查詢計數測試同一個手法。 */
  function countingClient() {
    let count = 0;
    const client = prisma.$extends({
      query: {
        $allModels: {
          async $allOperations({ query, args }) {
            count += 1;
            return query(args);
          },
        },
      },
    });
    return { client, reads: () => count };
  }

  it('組織樹的查詢次數不隨部門數增加', async () => {
    await createDepartment(prisma, { name: '總廠' });

    const small = countingClient();
    await getDepartmentTree(small.client as unknown as typeof prisma);
    const baseline = small.reads();

    for (let i = 0; i < 15; i += 1) await createDepartment(prisma, { name: '部門' + i });

    const large = countingClient();
    await getDepartmentTree(large.client as unknown as typeof prisma);

    expect(large.reads()).toBe(baseline);
    // 部門、成員數、路徑長度、被引用次數各一次
    expect(baseline).toBe(4);
  });

  it('簽核人解析的查詢次數不隨路徑長度增加', async () => {
    const schedule = await createWorkSchedule(prisma);
    const requester = await createUser(prisma, { workScheduleId: schedule.id });
    const own = await createDepartment(prisma, { name: '本部門' });
    await prisma.user.update({
      where: { id: requester.id },
      data: { departmentId: own.id },
    });

    const makePath = async (n: number) => {
      await prisma.approvalPathStep.deleteMany({ where: { departmentId: own.id } });
      for (let i = 0; i < n; i += 1) {
        const d = await createDepartment(prisma, { name: '關卡' + i + '-' + n });
        const boss = await createUser(prisma, { workScheduleId: schedule.id });
        await prisma.department.update({ where: { id: d.id }, data: { managerId: boss.id } });
        await prisma.approvalPathStep.create({
          data: { departmentId: own.id, stepOrder: i + 1, approverDepartmentId: d.id },
        });
      }
    };

    await makePath(1);
    const short = countingClient();
    await resolveApprovers(short.client as unknown as typeof prisma, {
      requesterId: requester.id,
      departmentId: own.id,
      requiredSteps: 1,
    });
    const baseline = short.reads();

    await makePath(6);
    const long = countingClient();
    await resolveApprovers(long.client as unknown as typeof prisma, {
      requesterId: requester.id,
      departmentId: own.id,
      requiredSteps: 1,
    });

    expect(long.reads()).toBe(baseline);
  });
});
