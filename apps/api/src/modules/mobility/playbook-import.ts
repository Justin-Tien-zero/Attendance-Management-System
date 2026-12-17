import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { fromBusinessDate } from '../../lib/datetime';
import type { PlaybookFile } from './playbook-file';
import { validatePlaybookFile, type PlaybookIssue } from './playbook-validate';

/**
 * 手冊匯入。
 *
 * 全有或全無：語意檢核不通過時完全不碰資料庫；寫入在單一交易內完成，
 * 任一步失敗時資料庫維持原狀。
 *
 * 與既有版本生效日相同時：
 *   - 既有版本尚未被任何事件採用 → 整份取代（刪除後重建，級聯刪除其步驟與相依）
 *   - 已被採用 → 拒絕。已展開的待辦指向那個版本的步驟，修正必須以新的生效日另立版本
 */

export type ImportPlaybookResult =
  | { ok: true; playbookId: string; versionId: string; replaced: boolean; stepCount: number }
  | { ok: false; reason: 'invalid'; issues: PlaybookIssue[] }
  | { ok: false; reason: 'version_in_use'; effectiveFrom: string };

/** 已被採用的版本在交易內被發現時，以此中止交易，讓先前的寫入一併回滾。 */
class VersionInUse extends Error {}

export async function importPlaybook(
  prisma: PrismaClient,
  file: PlaybookFile,
  options: { sourceFile?: string | null } = {},
): Promise<ImportPlaybookResult> {
  const issues = validatePlaybookFile(file);
  if (issues.length > 0) return { ok: false, reason: 'invalid', issues };

  try {
    return await prisma.$transaction(async (tx) => {
      const playbook = await tx.mobilityPlaybook.upsert({
        where: {
          originCountry_hostCountry: { originCountry: file.origin, hostCountry: file.host },
        },
        create: { originCountry: file.origin, hostCountry: file.host },
        update: {},
        select: { id: true },
      });
      // 鎖住手冊列，序列化同一本手冊的匯入：兩個同生效日的匯入不會同時通過「未被採用」的判定
      await tx.$queryRaw`SELECT id FROM mobility_playbooks WHERE id = ${playbook.id}::uuid FOR UPDATE`;

      const effectiveFrom = fromBusinessDate(file.effectiveFrom);
      const existing = await tx.mobilityPlaybookVersion.findUnique({
        where: { playbookId_effectiveFrom: { playbookId: playbook.id, effectiveFrom } },
        select: { id: true, _count: { select: { events: true } } },
      });
      if (existing && existing._count.events > 0) throw new VersionInUse();
      if (existing) await tx.mobilityPlaybookVersion.delete({ where: { id: existing.id } });

      const version = await tx.mobilityPlaybookVersion.create({
        data: {
          playbookId: playbook.id,
          effectiveFrom,
          sourceFile: options.sourceFile ?? null,
        },
        select: { id: true },
      });

      // 先在記憶體配好 id，相依關係才能一次寫入
      const idByCode = new Map(file.steps.map((s) => [s.code, randomUUID()]));
      await tx.mobilityStepTemplate.createMany({
        data: file.steps.map((step, index) => ({
          id: idByCode.get(step.code)!,
          versionId: version.id,
          code: step.code,
          anchorEvent: step.anchor,
          offsetValue: step.offset.value,
          offsetUnit: step.offset.unit,
          appliesTo: step.appliesTo,
          scope: step.scope,
          deadlineKind: step.deadline,
          owner: step.owner,
          requiresEvidence: step.requiresEvidence,
          legalBasis: step.legalBasis ?? null,
          texts: Object.fromEntries(
            Object.entries(step.texts).map(([locale, text]) => [
              locale,
              { title: text.title, description: text.description ?? null },
            ]),
          ),
          sortOrder: index,
        })),
      });
      await tx.mobilityStepDependency.createMany({
        data: file.steps.flatMap((step) =>
          step.dependsOn.map((code) => ({
            stepId: idByCode.get(step.code)!,
            dependsOnStepId: idByCode.get(code)!,
          })),
        ),
      });

      return {
        ok: true as const,
        playbookId: playbook.id,
        versionId: version.id,
        replaced: existing !== null,
        stepCount: file.steps.length,
      };
    });
  } catch (error) {
    if (error instanceof VersionInUse) {
      return { ok: false, reason: 'version_in_use', effectiveFrom: file.effectiveFrom };
    }
    throw error;
  }
}
