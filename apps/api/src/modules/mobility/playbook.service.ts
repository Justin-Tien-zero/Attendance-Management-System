import {
  ErrorCode,
  type Locale,
  type MobilityAnchorEvent,
  type MobilityCountry,
  type MobilityDeadlineKind,
  type MobilityOffsetUnit,
  type MobilityPlaybookSummary,
  type MobilityPlaybookVersionDetail,
  type MobilityRelation,
  type MobilityStep,
  type MobilityStepOwner,
  type MobilityStepScope,
  type MobilityStepText,
} from '@ams/shared';
import type { PrismaClient } from '@prisma/client';
import { AppError } from '../../lib/app-error';
import { businessDateToString } from '../../lib/datetime';
import type { PrismaTransaction } from '../../lib/prisma';

type Db = PrismaClient | PrismaTransaction;

/** 資料庫中的步驟列（不含關聯）。 */
export interface StepTemplateRow {
  id: string;
  code: string;
  anchorEvent: string;
  offsetValue: number;
  offsetUnit: string;
  appliesTo: string[];
  scope: string;
  deadlineKind: string;
  owner: string;
  requiresEvidence: boolean;
  legalBasis: string | null;
  texts: unknown;
}

/** 步驟列轉為 DTO。列舉欄位的值已由匯入檢核保證，這裡只做型別收斂。 */
export function toStep(row: StepTemplateRow, dependsOn: string[] = []): MobilityStep {
  return {
    id: row.id,
    code: row.code,
    anchorEvent: row.anchorEvent as MobilityAnchorEvent,
    offsetValue: row.offsetValue,
    offsetUnit: row.offsetUnit as MobilityOffsetUnit,
    appliesTo: row.appliesTo as MobilityRelation[],
    scope: row.scope as MobilityStepScope,
    deadlineKind: row.deadlineKind as MobilityDeadlineKind,
    owner: row.owner as MobilityStepOwner,
    requiresEvidence: row.requiresEvidence,
    legalBasis: row.legalBasis,
    texts: row.texts as Record<Locale, MobilityStepText>,
    dependsOn,
  };
}

const versionSummarySelect = {
  id: true,
  effectiveFrom: true,
  importedAt: true,
  _count: { select: { steps: true, events: true } },
} as const;

type VersionSummaryRow = {
  id: string;
  effectiveFrom: Date;
  importedAt: Date;
  _count: { steps: number; events: number };
};

function toVersionSummary(v: VersionSummaryRow) {
  return {
    id: v.id,
    effectiveFrom: businessDateToString(v.effectiveFrom),
    inUse: v._count.events > 0,
    stepCount: v._count.steps,
    importedAt: v.importedAt.toISOString(),
  };
}

export async function listPlaybooks(db: Db): Promise<MobilityPlaybookSummary[]> {
  const playbooks = await db.mobilityPlaybook.findMany({
    orderBy: [{ originCountry: 'asc' }, { hostCountry: 'asc' }],
    include: { versions: { select: versionSummarySelect, orderBy: { effectiveFrom: 'desc' } } },
  });
  return playbooks.map((p) => ({
    id: p.id,
    originCountry: p.originCountry as MobilityCountry,
    hostCountry: p.hostCountry as MobilityCountry,
    versions: p.versions.map(toVersionSummary),
  }));
}

export async function getPlaybookVersion(
  db: Db,
  playbookId: string,
  versionId: string,
): Promise<MobilityPlaybookVersionDetail> {
  const version = await db.mobilityPlaybookVersion.findFirst({
    where: { id: versionId, playbookId },
    select: {
      ...versionSummarySelect,
      playbook: { select: { id: true, originCountry: true, hostCountry: true } },
      steps: {
        orderBy: { sortOrder: 'asc' },
        include: { dependencies: { select: { dependsOn: { select: { code: true } } } } },
      },
    },
  });
  if (!version) throw new AppError(ErrorCode.NOT_FOUND, { params: { resource: 'playbook' } });

  return {
    ...toVersionSummary(version),
    playbookId: version.playbook.id,
    originCountry: version.playbook.originCountry as MobilityCountry,
    hostCountry: version.playbook.hostCountry as MobilityCountry,
    steps: version.steps.map((s) =>
      toStep(
        s,
        s.dependencies.map((d) => d.dependsOn.code),
      ),
    ),
  };
}
