import { ErrorCode } from '@ams/shared';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { fromBusinessDate } from '../lib/datetime';
import { importPlaybook } from '../modules/mobility/playbook-import';
import { createTestApp } from './app-fixture';
import { closeTestPrisma, getTestPrisma, resetDatabase } from './db';
import { createUser } from './factories';
import { grantCoordinator, jpPlaybook, loginUser, seedPlaybook } from './mobility-fixture';

/** 手冊匯入：全有或全無、取代尚未採用的版本、拒絕修改已採用的版本。 */

const prisma = getTestPrisma();

beforeEach(async () => {
  await resetDatabase(prisma);
});

afterAll(async () => {
  await closeTestPrisma();
});

/** 讓某版本被一個事件採用。 */
async function adoptVersion(versionId: string) {
  const user = await createUser(prisma);
  const mobilityCase = await prisma.mobilityCase.create({
    data: { assigneeId: user.id, originCountry: 'TW', hostCountry: 'JP' },
  });
  await prisma.mobilityCaseEvent.create({
    data: {
      caseId: mobilityCase.id,
      type: 'arrival',
      occurredOn: fromBusinessDate('2027-04-01'),
      playbookVersionId: versionId,
    },
  });
}

describe('手冊匯入', () => {
  it('匯入新版本：寫入步驟、三語系文字與相依關係', async () => {
    const result = await importPlaybook(prisma, jpPlaybook(), { sourceFile: 'tw-jp/2027.yaml' });
    expect(result).toMatchObject({ ok: true, replaced: false, stepCount: 9 });
    if (!result.ok) return;

    const steps = await prisma.mobilityStepTemplate.findMany({
      where: { versionId: result.versionId },
      include: { dependencies: { include: { dependsOn: true } } },
      orderBy: { sortOrder: 'asc' },
    });
    expect(steps.map((s) => s.code)[0]).toBe('pre.coe');
    const visa = steps.find((s) => s.code === 'pre.visa')!;
    expect(visa.offsetValue).toBe(-14);
    expect(visa.dependencies.map((d) => d.dependsOn.code)).toEqual(['pre.coe']);
    const movingIn = steps.find((s) => s.code === 'arr.moving_in')!;
    expect(movingIn.texts).toMatchObject({ ja: { title: '転入届', description: null } });

    const version = await prisma.mobilityPlaybookVersion.findUniqueOrThrow({
      where: { id: result.versionId },
    });
    expect(version.sourceFile).toBe('tw-jp/2027.yaml');
    expect(version.status).toBe('published');
  });

  it('檢核不通過時資料庫完全不變', async () => {
    const file = jpPlaybook();
    file.steps[0]!.dependsOn = ['pre.visa']; // 與 pre.visa 成環
    const result = await importPlaybook(prisma, file);

    expect(result).toMatchObject({ ok: false, reason: 'invalid' });
    expect(await prisma.mobilityPlaybook.count()).toBe(0);
    expect(await prisma.mobilityPlaybookVersion.count()).toBe(0);
    expect(await prisma.mobilityStepTemplate.count()).toBe(0);
  });

  it('取代尚未採用的版本：同生效日的檔案整份取代', async () => {
    await importPlaybook(prisma, jpPlaybook());
    const revised = jpPlaybook();
    revised.steps = revised.steps.filter((s) => s.code !== 'arr.school');
    revised.steps[0]!.texts.ja = { title: '在留資格認定証明書' };

    const result = await importPlaybook(prisma, revised);
    expect(result).toMatchObject({ ok: true, replaced: true, stepCount: 8 });

    expect(await prisma.mobilityPlaybookVersion.count()).toBe(1);
    expect(await prisma.mobilityStepTemplate.count()).toBe(8);
    const coe = await prisma.mobilityStepTemplate.findFirstOrThrow({ where: { code: 'pre.coe' } });
    expect(coe.texts).toMatchObject({ ja: { title: '在留資格認定証明書' } });
  });

  it('修改已採用的版本被拒絕，既有版本與步驟不變', async () => {
    const first = await importPlaybook(prisma, jpPlaybook());
    if (!first.ok) throw new Error('匯入失敗');
    await adoptVersion(first.versionId);

    const revised = jpPlaybook();
    revised.steps[0]!.offset.value = -90;
    const result = await importPlaybook(prisma, revised);

    expect(result).toEqual({ ok: false, reason: 'version_in_use', effectiveFrom: '2027-01-01' });
    const coe = await prisma.mobilityStepTemplate.findFirstOrThrow({
      where: { code: 'pre.coe', versionId: first.versionId },
    });
    expect(coe.offsetValue).toBe(-60);
    expect(await prisma.mobilityStepTemplate.count()).toBe(9);
  });

  it('以新的生效日另立版本不受已採用的版本影響', async () => {
    const first = await importPlaybook(prisma, jpPlaybook());
    if (!first.ok) throw new Error('匯入失敗');
    await adoptVersion(first.versionId);

    const result = await importPlaybook(prisma, jpPlaybook('2027-07-01'));
    expect(result).toMatchObject({ ok: true, replaced: false });
    expect(await prisma.mobilityPlaybookVersion.count()).toBe(2);
    expect(await prisma.mobilityPlaybook.count()).toBe(1);
  });
});

describe('手冊唯讀 API', () => {
  const { app } = createTestApp();

  it('承辦人檢視手冊：清單與版本的步驟、相依關係', async () => {
    await seedPlaybook(prisma, jpPlaybook());
    const { user, cookie } = await loginUser(app, prisma);
    await grantCoordinator(prisma, user.id, ['IN']); // 任一國的承辦權限即可檢視所有手冊

    const list = await request(app).get('/api/mobility/playbooks').set('Cookie', cookie);
    expect(list.status).toBe(200);
    const playbook = list.body.items[0];
    expect(playbook).toMatchObject({ originCountry: 'TW', hostCountry: 'JP' });
    expect(playbook.versions[0]).toMatchObject({
      effectiveFrom: '2027-01-01',
      inUse: false,
      stepCount: 9,
    });

    const detail = await request(app)
      .get(`/api/mobility/playbooks/${playbook.id}/versions/${playbook.versions[0].id}`)
      .set('Cookie', cookie);
    expect(detail.status).toBe(200);
    const visa = detail.body.version.steps.find((s: { code: string }) => s.code === 'pre.visa');
    expect(visa).toMatchObject({
      anchorEvent: 'arrival',
      offsetValue: -14,
      offsetUnit: 'day',
      requiresEvidence: true,
      dependsOn: ['pre.coe'],
    });
    expect(visa.texts.ja.title).toBe('手続き pre.visa');
  });

  it('管理者可以檢視手冊', async () => {
    const { cookie } = await loginUser(app, prisma, { role: 'admin' });
    const res = await request(app).get('/api/mobility/playbooks').set('Cookie', cookie);
    expect(res.status).toBe(200);
  });

  it('沒有任何承辦權限的一般使用者被拒絕', async () => {
    const { cookie } = await loginUser(app, prisma);
    const res = await request(app).get('/api/mobility/playbooks').set('Cookie', cookie);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe(ErrorCode.FORBIDDEN);
  });

  it('停用的承辦人權限失效', async () => {
    const { user, cookie } = await loginUser(app, prisma);
    await grantCoordinator(prisma, user.id, ['JP']);
    await prisma.user.update({ where: { id: user.id }, data: { status: 'suspended' } });
    const res = await request(app).get('/api/mobility/playbooks').set('Cookie', cookie);
    expect([401, 403]).toContain(res.status);
  });

  it('已被採用的版本標示 inUse', async () => {
    const versionId = await seedPlaybook(prisma, jpPlaybook());
    await adoptVersion(versionId);
    const { cookie } = await loginUser(app, prisma, { role: 'admin' });
    const res = await request(app).get('/api/mobility/playbooks').set('Cookie', cookie);
    expect(res.body.items[0].versions[0].inUse).toBe(true);
  });
});
