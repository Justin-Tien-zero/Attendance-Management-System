import type { MobilityPlaybookVersionSummary, MobilityStep } from '@ams/shared';
import { useQuery } from '@tanstack/react-query';
import { Alert, Card, Empty, Select, Space, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { mobilityApi } from '../../api/mobility';
import { fmtDateTime } from '../../lib/format';
import { offsetLabel, stepText } from './display';

/**
 * 手冊唯讀檢視：手冊、版本與生效日、是否已採用，以及步驟清單。
 *
 * 手冊只能由指令匯入，這頁不提供編輯；顯示法源是為了讓承辦人能逐條核對內容。
 */
export function MobilityPlaybooksPage() {
  const { t, i18n } = useTranslation(['mobility', 'common']);
  const [playbookId, setPlaybookId] = useState<string>();
  const [versionId, setVersionId] = useState<string>();

  const playbooks = useQuery({
    queryKey: ['mobility', 'playbooks'],
    queryFn: mobilityApi.playbooks,
  });
  const playbook = playbooks.data?.find((p) => p.id === playbookId);

  // 預設選第一本手冊的最新版本
  useEffect(() => {
    if (!playbookId && playbooks.data?.[0]) setPlaybookId(playbooks.data[0].id);
  }, [playbookId, playbooks.data]);
  useEffect(() => {
    if (playbook && !playbook.versions.some((v) => v.id === versionId)) {
      // 版本依生效日新到舊排列
      setVersionId(playbook.versions[0]?.id);
    }
  }, [playbook, versionId]);

  const version = useQuery({
    queryKey: ['mobility', 'playbook-version', playbookId, versionId],
    queryFn: () => mobilityApi.playbookVersion(playbookId!, versionId!),
    enabled: !!playbookId && !!versionId,
  });

  const codeTitle = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of version.data?.steps ?? []) {
      map.set(s.code, stepText(s.texts, i18n.language)?.title ?? s.code);
    }
    return map;
  }, [version.data, i18n.language]);

  const versionColumns: ColumnsType<MobilityPlaybookVersionSummary> = [
    { title: t('mobility:playbook.effectiveFrom'), dataIndex: 'effectiveFrom', width: 140 },
    {
      title: t('mobility:playbook.inUse'),
      dataIndex: 'inUse',
      width: 120,
      render: (v: boolean) =>
        v ? <Tag color="processing">{t('mobility:playbook.adopted')}</Tag> : t('common:no'),
    },
    { title: t('mobility:playbook.stepCount'), dataIndex: 'stepCount', width: 100, align: 'right' },
    {
      title: t('mobility:playbook.importedAt'),
      dataIndex: 'importedAt',
      width: 160,
      render: (v: string) => fmtDateTime(v),
    },
  ];

  const stepColumns: ColumnsType<MobilityStep> = [
    {
      title: t('mobility:field.step'),
      width: 225,
      className: 'wb-wrap',
      render: (_, s) => {
        const text = stepText(s.texts, i18n.language);
        return (
          <Space direction="vertical" size={2}>
            <Typography.Text strong>{text?.title ?? s.code}</Typography.Text>
            {text?.description && (
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {text.description}
              </Typography.Text>
            )}
            <Typography.Text type="secondary" code style={{ fontSize: 11 }}>
              {s.code}
            </Typography.Text>
          </Space>
        );
      },
    },
    {
      title: t('mobility:field.offset'),
      width: 130,
      className: 'wb-wrap',
      render: (_, s) => offsetLabel(t, s),
    },
    {
      title: t('mobility:field.appliesTo'),
      width: 120,
      className: 'wb-wrap',
      render: (_, s) => s.appliesTo.map((r) => t('mobility:relation.' + r)).join('、'),
    },
    {
      title: t('mobility:field.scope'),
      width: 95,
      className: 'wb-wrap',
      render: (_, s) => t('mobility:scope.' + s.scope),
    },
    {
      title: t('mobility:field.deadlineKind'),
      width: 100,
      render: (_, s) => (
        <Tag color={s.deadlineKind === 'statutory' ? 'red' : 'default'}>
          {t('mobility:deadlineKind.' + s.deadlineKind)}
        </Tag>
      ),
    },
    {
      title: t('mobility:field.owner'),
      width: 100,
      className: 'wb-wrap',
      render: (_, s) => t('mobility:owner.' + s.owner),
    },
    {
      title: t('mobility:field.legalBasis'),
      dataIndex: 'legalBasis',
      width: 165,
      className: 'wb-wrap',
      render: (v: string | null) => v ?? '-',
    },
    {
      title: t('mobility:field.evidence'),
      dataIndex: 'requiresEvidence',
      width: 80,
      render: (v: boolean) => (v ? t('mobility:playbook.evidenceRequired') : '-'),
    },
    {
      title: t('mobility:field.prerequisites'),
      dataIndex: 'dependsOn',
      width: 130,
      className: 'wb-wrap',
      render: (codes: string[]) =>
        codes.length ? codes.map((c) => codeTitle.get(c) ?? c).join('、') : '-',
    },
  ];

  if (!playbooks.isLoading && (playbooks.data ?? []).length === 0) {
    return (
      <Card>
        <Empty description={t('mobility:playbook.none')} />
      </Card>
    );
  }

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Typography.Title level={3} style={{ margin: 0 }}>
        {t('mobility:playbook.title')}
      </Typography.Title>
      <Alert type="info" showIcon message={t('mobility:playbook.disclaimer')} />
      <Card>
        <Space wrap style={{ marginBottom: 16 }}>
          <Select
            style={{ width: 220 }}
            loading={playbooks.isLoading}
            value={playbookId}
            onChange={(v: string) => {
              setPlaybookId(v);
              setVersionId(undefined);
            }}
            options={(playbooks.data ?? []).map((p) => ({
              value: p.id,
              label: `${t('mobility:country.' + p.originCountry)} → ${t('mobility:country.' + p.hostCountry)}`,
            }))}
          />
          <Select
            style={{ width: 260 }}
            value={versionId}
            onChange={(v: string) => setVersionId(v)}
            options={(playbook?.versions ?? []).map((v) => ({
              value: v.id,
              label: t('mobility:event.version', { date: v.effectiveFrom }),
            }))}
          />
        </Space>
        <Table
          rowKey="id"
          size="small"
          columns={versionColumns}
          dataSource={playbook?.versions ?? []}
          pagination={false}
          onRow={(v) => ({ onClick: () => setVersionId(v.id), style: { cursor: 'pointer' } })}
          rowClassName={(v) => (v.id === versionId ? 'ant-table-row-selected' : '')}
        />
      </Card>
      <Card title={t('mobility:playbook.steps')}>
        <Table
          rowKey="id"
          size="small"
          loading={version.isLoading}
          columns={stepColumns}
          dataSource={version.data?.steps ?? []}
          pagination={false}
          tableLayout="fixed"
          scroll={{ x: 1145 }}
        />
      </Card>
    </Space>
  );
}
