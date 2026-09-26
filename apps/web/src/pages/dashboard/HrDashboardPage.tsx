import {
  DashboardDimension,
  DashboardInterval,
  UNASSIGNED_GROUP_KEY,
  type AttendanceGroup,
} from '@ams/shared';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Card,
  Col,
  DatePicker,
  Drawer,
  Empty,
  Radio,
  Row,
  Segmented,
  Select,
  Space,
  Spin,
  Statistic,
  Table,
  Typography,
} from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { dashboardApi, type DashboardRange } from '../../api/dashboard';
import { describeError } from '../../lib/errors';

/**
 * 人力與出勤儀表板。
 *
 * 此頁暫時只有英文：字串仍走語系字典（兩份字典填相同的英文值），
 * 日後補翻譯只需改 zh-TW 的值，不必動這支程式。
 */

const { Title, Text } = Typography;
const DATE_FORMAT = 'YYYY-MM-DD';

/** 分類色盤。順序固定，讓同一個部門在不同圖表拿到同一個顏色。 */
const PALETTE = [
  '#3b6fd4',
  '#38a3a5',
  '#e0894a',
  '#8265c9',
  '#c95b7a',
  '#4a9d5f',
  '#b8952f',
  '#5c7a99',
];

type RangePreset = 'thisMonth' | 'lastMonth' | 'last90Days' | 'thisYear';

function presetRange(preset: RangePreset): [Dayjs, Dayjs] {
  const today = dayjs();
  switch (preset) {
    case 'thisMonth':
      return [today.startOf('month'), today.endOf('month')];
    case 'lastMonth': {
      const last = today.subtract(1, 'month');
      return [last.startOf('month'), last.endOf('month')];
    }
    case 'last90Days':
      return [today.subtract(89, 'day'), today];
    case 'thisYear':
      return [today.startOf('year'), today];
  }
}

export function HrDashboardPage() {
  const { t } = useTranslation(['dashboard', 'common']);
  const [range, setRange] = useState<[Dayjs, Dayjs]>(() => presetRange('thisMonth'));
  const [interval, setInterval] = useState<DashboardInterval>(DashboardInterval.MONTH);
  const [drillDown, setDrillDown] = useState<{
    dimension: DashboardDimension;
    groupKey: string | null;
    label: string;
  } | null>(null);

  const params: DashboardRange = {
    from: range[0].format(DATE_FORMAT),
    to: range[1].format(DATE_FORMAT),
  };

  const workforce = useQuery({
    queryKey: ['dashboard', 'workforce', params, interval],
    queryFn: () => dashboardApi.workforce(params, interval),
  });
  const attendance = useQuery({
    queryKey: ['dashboard', 'attendance', params],
    queryFn: () => dashboardApi.attendance(params),
  });

  // 部門識別碼在圖表上要顯示為部門名稱
  const departmentNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const g of attendance.data?.byDepartment ?? []) map.set(g.key, g.label);
    return map;
  }, [attendance.data]);

  const labelOf = (key: string) =>
    key === UNASSIGNED_GROUP_KEY ? t('dashboard:unassigned') : (departmentNames.get(key) ?? key);

  const error = workforce.error ?? attendance.error;

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <div>
        <Title level={3} style={{ marginBottom: 0 }}>
          {t('dashboard:title')}
        </Title>
        <Text type="secondary">{t('dashboard:subtitle')}</Text>
      </div>

      <Card size="small">
        <Space wrap align="center">
          <Text strong>{t('dashboard:period.label')}</Text>
          <DatePicker.RangePicker
            value={range}
            allowClear={false}
            format={DATE_FORMAT}
            onChange={(v) => v?.[0] && v[1] && setRange([v[0], v[1]])}
          />
          <Segmented<RangePreset>
            options={(['thisMonth', 'lastMonth', 'last90Days', 'thisYear'] as const).map((p) => ({
              label: t('dashboard:period.' + p),
              value: p,
            }))}
            onChange={(p) => setRange(presetRange(p))}
          />
        </Space>
        {attendance.data && (
          <div style={{ marginTop: 8 }}>
            <Text type="secondary">
              {t('dashboard:period.attendanceThrough', {
                date: attendance.data.period.attendanceThrough,
              })}
            </Text>
          </div>
        )}
      </Card>

      {error && <Alert type="error" showIcon message={describeError(t, error)} />}

      <WorkforceCards data={workforce.data} loading={workforce.isPending} />

      <Row gutter={[16, 16]}>
        <Col xs={24} lg={8}>
          <Card title={t('dashboard:attendance.overall')} loading={attendance.isPending}>
            <Statistic
              value={attendance.data?.overall.rate ?? undefined}
              suffix={attendance.data?.overall.rate === null ? undefined : '%'}
              precision={1}
              formatter={
                attendance.data?.overall.rate === null
                  ? () => t('dashboard:notApplicable')
                  : undefined
              }
            />
            <Text type="secondary">{t('dashboard:attendance.overallHint')}</Text>
            <div style={{ marginTop: 12 }}>
              <a
                onClick={() =>
                  setDrillDown({
                    dimension: DashboardDimension.DEPARTMENT,
                    groupKey: null,
                    label: t('dashboard:attendance.overall'),
                  })
                }
              >
                {t('dashboard:daily.heading')} →
              </a>
            </div>
          </Card>
        </Col>

        <Col xs={24} lg={8}>
          <AttendanceBarCard
            title={t('dashboard:attendance.byDepartment')}
            groups={attendance.data?.byDepartment}
            loading={attendance.isPending}
            labelOf={labelOf}
            onSelect={(g) =>
              setDrillDown({
                dimension: DashboardDimension.DEPARTMENT,
                groupKey: g.key,
                label: labelOf(g.key),
              })
            }
          />
        </Col>

        <Col xs={24} lg={8}>
          <AttendanceBarCard
            title={t('dashboard:attendance.byShift')}
            groups={attendance.data?.byShift}
            loading={attendance.isPending}
            labelOf={(key) => (key === UNASSIGNED_GROUP_KEY ? t('dashboard:unassigned') : key)}
            onSelect={(g) =>
              setDrillDown({
                dimension: DashboardDimension.SHIFT,
                groupKey: g.key,
                label: g.key === UNASSIGNED_GROUP_KEY ? t('dashboard:unassigned') : g.key,
              })
            }
          />
        </Col>
      </Row>

      <Row gutter={[16, 16]}>
        <Col xs={24} lg={12}>
          <Card
            title={t('dashboard:growth.heading')}
            loading={workforce.isPending}
            extra={
              <Radio.Group
                size="small"
                value={interval}
                onChange={(e) => setInterval(e.target.value)}
              >
                <Radio.Button value={DashboardInterval.MONTH}>
                  {t('dashboard:growth.byMonth')}
                </Radio.Button>
                <Radio.Button value={DashboardInterval.YEAR}>
                  {t('dashboard:growth.byYear')}
                </Radio.Button>
              </Radio.Group>
            }
          >
            <ResponsiveContainer width="100%" height={260}>
              <LineChart data={workforce.data?.headcountTrend ?? []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e8e8e8" />
                <XAxis dataKey="label" />
                <YAxis allowDecimals={false} />
                <Tooltip />
                <Line
                  type="monotone"
                  dataKey="headcount"
                  name={t('dashboard:growth.headcount')}
                  stroke={PALETTE[0]}
                  strokeWidth={2}
                  dot={{ r: 3 }}
                />
              </LineChart>
            </ResponsiveContainer>
          </Card>
        </Col>

        <Col xs={24} lg={6}>
          <DonutCard
            title={t('dashboard:composition.gender')}
            slices={workforce.data?.genderComposition}
            loading={workforce.isPending}
            labelOf={(key) => t('dashboard:gender.' + key, { defaultValue: key })}
          />
        </Col>

        <Col xs={24} lg={6}>
          <DonutCard
            title={t('dashboard:composition.department')}
            slices={workforce.data?.departmentComposition}
            loading={workforce.isPending}
            labelOf={labelOf}
          />
        </Col>
      </Row>

      <DailyDrawer
        open={drillDown !== null}
        range={params}
        selection={drillDown}
        departmentOptions={attendance.data?.byDepartment ?? []}
        shiftOptions={attendance.data?.byShift ?? []}
        labelOf={labelOf}
        onChange={setDrillDown}
        onClose={() => setDrillDown(null)}
      />
    </Space>
  );
}

function WorkforceCards({
  data,
  loading,
}: {
  data: Awaited<ReturnType<typeof dashboardApi.workforce>> | undefined;
  loading: boolean;
}) {
  const { t } = useTranslation(['dashboard']);
  const s = data?.summary;

  /** 年資以「N yr M mo」呈現，單看月數超過兩位數就不好讀 */
  const tenure = (months: number | null | undefined) => {
    if (months === null || months === undefined) return t('dashboard:notApplicable');
    // 先四捨五入到整數月再拆年月，否則 47.6 個月會拆成「3 yr 12 mo」而非「4 yr 0 mo」
    const whole = Math.round(months);
    const years = Math.floor(whole / 12);
    const rest = whole % 12;
    return years > 0
      ? `${t('dashboard:workforce.years', { count: years })} ${t('dashboard:workforce.months', { count: rest })}`
      : t('dashboard:workforce.months', { count: rest });
  };

  const cards = [
    {
      title: t('dashboard:workforce.totalEmployees'),
      hint: t('dashboard:workforce.totalEmployeesHint'),
      value: s?.totalEmployees ?? 0,
    },
    {
      title: t('dashboard:workforce.employeesLeft'),
      hint: t('dashboard:workforce.employeesLeftHint'),
      value: s?.employeesLeft ?? 0,
    },
    {
      title: t('dashboard:workforce.attritionRate'),
      hint: t('dashboard:workforce.attritionRateHint'),
      // null 表示期初與期末皆無人，顯示不適用而非 0
      value: s?.attritionRate ?? null,
      suffix: '%',
    },
    {
      title: t('dashboard:workforce.avgTenure'),
      hint: t('dashboard:workforce.avgTenureHint'),
      text: tenure(s?.avgTenureMonths),
    },
  ];

  return (
    <Row gutter={[16, 16]}>
      {cards.map((c) => (
        <Col xs={12} lg={6} key={c.title}>
          <Card loading={loading}>
            {'text' in c ? (
              <Statistic title={c.title} value={c.text} />
            ) : (
              <Statistic
                title={c.title}
                value={c.value === null ? t('dashboard:notApplicable') : c.value}
                suffix={c.value === null ? undefined : c.suffix}
                precision={c.suffix ? 2 : 0}
              />
            )}
            <Text type="secondary" style={{ fontSize: 12 }}>
              {c.hint}
            </Text>
          </Card>
        </Col>
      ))}
    </Row>
  );
}

function AttendanceBarCard({
  title,
  groups,
  loading,
  labelOf,
  onSelect,
}: {
  title: string;
  groups: AttendanceGroup[] | undefined;
  loading: boolean;
  labelOf: (key: string) => string;
  onSelect: (group: AttendanceGroup) => void;
}) {
  const { t } = useTranslation(['dashboard']);
  const rows = (groups ?? []).map((g) => ({ ...g, name: labelOf(g.key) }));

  return (
    <Card title={title} loading={loading}>
      {rows.length === 0 ? (
        <Empty description={t('dashboard:empty')} />
      ) : (
        <>
          {/* 高度隨分組數成長：固定高度時部門一多，recharts 會自動省略座標軸標籤，
              使用者就看不出哪一條是哪個部門 */}
          <ResponsiveContainer width="100%" height={Math.max(260, rows.length * 28 + 40)}>
            <BarChart data={rows} layout="vertical" margin={{ left: 8 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e8e8e8" horizontal={false} />
              <XAxis type="number" domain={[0, 100]} unit="%" />
              <YAxis
                type="category"
                dataKey="name"
                width={96}
                interval={0}
                tick={{ fontSize: 12 }}
              />
              <Tooltip formatter={(v) => String(v) + '%'} />
              <Bar
                dataKey="rate"
                name={title}
                radius={[0, 4, 4, 0]}
                onClick={(_, index) => rows[index] && onSelect(rows[index])}
                cursor="pointer"
              >
                {rows.map((r, i) => (
                  <Cell key={r.key} fill={PALETTE[i % PALETTE.length]} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
          <Text type="secondary" style={{ fontSize: 12 }}>
            {t('dashboard:attendance.drillDownHint')}
          </Text>
        </>
      )}
    </Card>
  );
}

function DonutCard({
  title,
  slices,
  loading,
  labelOf,
}: {
  title: string;
  slices: { key: string; count: number; percentage: number }[] | undefined;
  loading: boolean;
  labelOf: (key: string) => string;
}) {
  const { t } = useTranslation(['dashboard']);
  const rows = (slices ?? [])
    .filter((s) => s.count > 0)
    .map((s) => ({ ...s, name: labelOf(s.key) }));

  return (
    <Card title={title} loading={loading}>
      {rows.length === 0 ? (
        <Empty description={t('dashboard:empty')} />
      ) : (
        <ResponsiveContainer width="100%" height={260}>
          <PieChart>
            <Pie
              data={rows}
              dataKey="count"
              nameKey="name"
              innerRadius="55%"
              outerRadius="80%"
              paddingAngle={2}
            >
              {rows.map((r, i) => (
                <Cell key={r.key} fill={PALETTE[i % PALETTE.length]} />
              ))}
            </Pie>
            <Tooltip
              formatter={(value, _name, entry) => {
                const slice = entry?.payload as { percentage?: number; name?: string } | undefined;
                return [`${value} (${slice?.percentage ?? 0}%)`, slice?.name ?? ''];
              }}
            />
            <Legend verticalAlign="bottom" height={36} />
          </PieChart>
        </ResponsiveContainer>
      )}
    </Card>
  );
}

function DailyDrawer({
  open,
  range,
  selection,
  departmentOptions,
  shiftOptions,
  labelOf,
  onChange,
  onClose,
}: {
  open: boolean;
  range: DashboardRange;
  selection: { dimension: DashboardDimension; groupKey: string | null; label: string } | null;
  departmentOptions: AttendanceGroup[];
  shiftOptions: AttendanceGroup[];
  labelOf: (key: string) => string;
  onChange: (
    s: { dimension: DashboardDimension; groupKey: string | null; label: string } | null,
  ) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation(['dashboard', 'common']);
  const dimension = selection?.dimension ?? DashboardDimension.DEPARTMENT;
  const groupKey = selection?.groupKey ?? null;

  const daily = useQuery({
    queryKey: ['dashboard', 'daily', range, dimension, groupKey],
    queryFn: () => dashboardApi.daily(range, dimension, groupKey),
    enabled: open,
  });

  const options =
    dimension === DashboardDimension.DEPARTMENT
      ? departmentOptions.map((g) => ({ value: g.key, label: labelOf(g.key) }))
      : shiftOptions.map((g) => ({
          value: g.key,
          label: g.key === UNASSIGNED_GROUP_KEY ? t('dashboard:unassigned') : g.key,
        }));

  return (
    <Drawer
      open={open}
      onClose={onClose}
      width={760}
      title={t('dashboard:daily.heading')}
      destroyOnClose
    >
      <Space direction="vertical" size="middle" style={{ width: '100%' }}>
        <Space wrap>
          <Text strong>{t('dashboard:daily.dimension')}</Text>
          <Segmented<DashboardDimension>
            value={dimension}
            options={[
              { label: t('dashboard:daily.department'), value: DashboardDimension.DEPARTMENT },
              { label: t('dashboard:daily.shift'), value: DashboardDimension.SHIFT },
            ]}
            // 切換維度時清掉原本選的分組，否則部門識別碼會被當成班別代碼
            onChange={(d) => onChange({ dimension: d, groupKey: null, label: '' })}
          />
          <Select
            style={{ minWidth: 200 }}
            allowClear
            value={groupKey ?? undefined}
            placeholder={
              dimension === DashboardDimension.DEPARTMENT
                ? t('dashboard:daily.allDepartments')
                : t('dashboard:daily.allShifts')
            }
            options={options}
            onChange={(key) =>
              onChange({ dimension, groupKey: key ?? null, label: key ? labelOf(key) : '' })
            }
          />
        </Space>

        {daily.isPending ? (
          <Spin />
        ) : (
          <Table
            size="small"
            rowKey="date"
            pagination={false}
            scroll={{ y: 460 }}
            dataSource={daily.data?.rows ?? []}
            columns={[
              { title: t('dashboard:daily.date'), dataIndex: 'date' },
              {
                title: t('dashboard:daily.expectedHeadcount'),
                dataIndex: 'expectedHeadcount',
                align: 'right' as const,
              },
              {
                title: t('dashboard:daily.attendedHeadcount'),
                dataIndex: 'attendedHeadcount',
                align: 'right' as const,
              },
              {
                title: t('dashboard:daily.absentHeadcount'),
                dataIndex: 'absentHeadcount',
                align: 'right' as const,
              },
              {
                title: t('dashboard:daily.rate'),
                dataIndex: 'rate',
                align: 'right' as const,
                render: (v: number | null) => (v === null ? t('dashboard:notApplicable') : v + '%'),
              },
            ]}
            summary={() => {
              const totals = daily.data?.totals;
              if (!totals) return null;
              return (
                <Table.Summary.Row>
                  <Table.Summary.Cell index={0}>
                    <Text strong>{t('dashboard:daily.total')}</Text>
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={1} align="right">
                    {totals.expectedDays}
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={2} align="right">
                    {totals.attendedDays}
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={3} align="right">
                    {totals.absentDays}
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={4} align="right">
                    <Text strong>
                      {totals.rate === null ? t('dashboard:notApplicable') : totals.rate + '%'}
                    </Text>
                  </Table.Summary.Cell>
                </Table.Summary.Row>
              );
            }}
          />
        )}
      </Space>
    </Drawer>
  );
}
