import {
  DashboardDimension,
  DashboardInterval,
  UNASSIGNED_GROUP_KEY,
  type AttendanceGroup,
} from '@ams/shared';
import { useQuery } from '@tanstack/react-query';
import { Alert, DatePicker, Drawer, Segmented, Select, Space, Spin, Table, Typography } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Heading, Icon, Rule } from '../../components/ledger';
import { dashboardApi, type DashboardRange } from '../../api/dashboard';
import { describeError } from '../../lib/errors';

/**
 * 人力與出勤儀表板。
 *
 * 構成是「例外報告」：頁面先說出哪裡低於基準，再讓人查證，而不是把十二個
 * 等重的方塊並排讓讀者自己找。方向契約見
 * .impeccable/surfaces/src-pages-dashboard-hrdashboardpage-tsx.md。
 *
 * 此頁暫時只有英文：字串仍走語系字典（兩份字典填相同的英文值），
 * 日後補翻譯只需改 zh-TW 的值，不必動這支程式。
 */

const { Text } = Typography;
const DATE_FORMAT = 'YYYY-MM-DD';

/**
 * 組成環圈的墨階。
 *
 * 這個世界沒有分類色盤——色盤驗證器對它的 chroma floor 直接判定「reads gray」，
 * 因為值更簿本來就是無彩度的。因此環圈只承載「比例」，身分由旁邊的排序清單與
 * 直接標籤負責；墨階依切片大小遞減，是單調的明度序列而非分類色。
 */
const INK_RAMP: [number, number, number][] = [
  [29, 43, 58],
  [179, 184, 192],
];

/**
 * 依切片在排序中的位置，於墨階兩端之間連續內插。
 *
 * 固定四階會讓第四名之後的切片全部同色——13 個部門有 10 個共用一個色塊，
 * 那個圖例欄看起來像索引卻不指認任何東西。
 */
function rampStep(index: number, total: number): string {
  const t = total <= 1 ? 0 : index / (total - 1);
  const [a, b] = INK_RAMP;
  const c = a.map((from, i) => Math.round(from + (b[i]! - from) * t));
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
}

/**
 * 例外的門檻：低於整體出勤率多少個百分點才算「需要處理」。
 *
 * 用「低於平均」當門檻是錯的——那不是異常，是分佈的下半部：半數組別必然入列，
 * 而低 0.1 點與低 25 點會印成同一種警示墨，警示就不再指認任何東西。
 * 這個值印在頁面上，讀者必須知道那條線畫在哪。
 */
const MATERIAL_GAP_POINTS = 3;

/**
 * 人數成長趨勢的固定區間。
 *
 * 趨勢問的是「人力目前走到哪裡」，與「某一段被查詢的期間內發生了什麼」是不同的問題。
 * 跟著頁面期間走，預設的當月就只剩一個資料點，折線畫不出線。
 * 因此這個區間以**今日**為基準，不隨頁面上方的期間篩選改變。
 */
export const TREND_MONTHS = 12;
export const TREND_YEARS = 5;

export function trendRange(
  interval: DashboardInterval,
  today: Dayjs = dayjs(),
): { from: string; to: string } {
  const from =
    interval === DashboardInterval.YEAR
      ? today.subtract(TREND_YEARS - 1, 'year').startOf('year')
      : today.subtract(TREND_MONTHS - 1, 'month').startOf('month');
  return { from: from.format(DATE_FORMAT), to: today.format(DATE_FORMAT) };
}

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

type Selection = { dimension: DashboardDimension; groupKey: string | null; label: string };

/** 例外：低於整體基準的分組，附上差距。差距越大排越前面。 */
interface Exception {
  dimension: DashboardDimension;
  group: AttendanceGroup;
  label: string;
  gap: number;
}

export function HrDashboardPage() {
  const { t } = useTranslation(['dashboard', 'common']);
  const [range, setRange] = useState<[Dayjs, Dayjs]>(() => presetRange('thisMonth'));
  const [interval, setInterval] = useState<DashboardInterval>(DashboardInterval.MONTH);
  const [drillDown, setDrillDown] = useState<Selection | null>(null);

  const params: DashboardRange = {
    from: range[0].format(DATE_FORMAT),
    to: range[1].format(DATE_FORMAT),
  };

  // 人力指標（在職、離職、離職率、年資、組成）走頁面期間
  const workforce = useQuery({
    queryKey: ['dashboard', 'workforce', params, interval],
    queryFn: () => dashboardApi.workforce(params, interval),
  });

  /*
   * 趨勢走自己的固定區間，因此是另一次查詢、另一組 query key。
   * key 裡刻意不含 params：切換頁面期間時它不該重取，資料點也不該改變。
   */
  const trendParams = useMemo(() => trendRange(interval), [interval]);
  const trend = useQuery({
    queryKey: ['dashboard', 'workforce', 'trend', trendParams, interval],
    queryFn: () => dashboardApi.workforce(trendParams, interval),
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
  const shiftLabelOf = (key: string) =>
    key === UNASSIGNED_GROUP_KEY ? t('dashboard:unassigned') : key;

  const overall = attendance.data?.overall.rate ?? null;

  /**
   * 例外＝低於整體出勤率達門檻以上者。基準相對於整體而非固定值，
   * 因此淡旺季都讀得出相對位置；門檻則確保入列的是值得處理的差距。
   */
  const exceptions = useMemo<Exception[]>(() => {
    if (overall === null || !attendance.data) return [];
    const collect = (
      groups: AttendanceGroup[],
      dimension: DashboardDimension,
      label: typeof labelOf,
    ) =>
      groups
        .filter(
          (g) => g.rate !== null && overall - g.rate >= MATERIAL_GAP_POINTS && g.expectedDays > 0,
        )
        .map((g) => ({ dimension, group: g, label: label(g.key), gap: overall - (g.rate ?? 0) }));
    return [
      ...collect(attendance.data.byDepartment, DashboardDimension.DEPARTMENT, labelOf),
      ...collect(attendance.data.byShift, DashboardDimension.SHIFT, shiftLabelOf),
    ].sort((a, b) => b.gap - a.gap);
  }, [attendance.data, overall, departmentNames, t]);

  const error = workforce.error ?? attendance.error ?? trend.error;

  return (
    <div className="wb-hr">
      <div>
        <Heading level={1}>{t('dashboard:title')}</Heading>
        <Text type="secondary">{t('dashboard:subtitle')}</Text>
      </div>

      <div className="wb-hr-period">
        <span className="wb-colhead">{t('dashboard:period.label')}</span>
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
        {attendance.data && (
          <span className="wb-muted" style={{ fontSize: 'var(--t-record)' }}>
            {t('dashboard:period.attendanceThrough', {
              date: attendance.data.period.attendanceThrough,
            })}
          </span>
        )}
      </div>

      {error && <Alert type="error" message={describeError(t, error)} />}

      <WorkforceBanner data={workforce.data} />

      <div className="wb-hr-lead">
        <section>
          <Heading>{t('dashboard:exceptions.heading')}</Heading>
          {/* 門檻寫在頁面上：不說出那條線畫在哪，紅色就無從判讀 */}
          {overall !== null && (
            <p className="wb-muted" style={{ fontSize: 'var(--t-record)', margin: 0 }}>
              {t('dashboard:exceptions.threshold', {
                points: MATERIAL_GAP_POINTS,
                overall: overall.toFixed(1),
              })}
            </p>
          )}
          <ExceptionList
            exceptions={exceptions}
            loading={attendance.isPending}
            hasBaseline={overall !== null}
            onSelect={(e) =>
              setDrillDown({ dimension: e.dimension, groupKey: e.group.key, label: e.label })
            }
          />
        </section>

        <section className="wb-hr-col">
          <Heading>{t('dashboard:attendance.overall')}</Heading>
          <p className="wb-readout" style={{ margin: 'calc(var(--u) * 3) 0 0' }}>
            {overall === null ? t('dashboard:notApplicable') : overall.toFixed(1) + '%'}
          </p>
          <p className="wb-muted" style={{ fontSize: 'var(--t-record)', marginBlock: 'var(--u)' }}>
            {t('dashboard:attendance.overallHint')}
          </p>
          {attendance.data && (
            <p style={{ fontSize: 'var(--t-record)', margin: 0 }}>
              {t('dashboard:attendance.composition', {
                expected: attendance.data.overall.expectedDays,
                absent: attendance.data.overall.absentDays,
              })}
            </p>
          )}
          {/* 用 button 而非 <a onClick>：後者不在 tab 順序裡，
              這一欄唯一的動作會變成只有滑鼠按得到，焦點框也永遠不會出現 */}
          <div style={{ marginBlockStart: 'calc(var(--u) * 4)' }}>
            <button
              type="button"
              className="wb-linkbtn"
              onClick={() =>
                setDrillDown({
                  dimension: DashboardDimension.DEPARTMENT,
                  groupKey: null,
                  label: t('dashboard:attendance.overall'),
                })
              }
            >
              <span>{t('dashboard:daily.heading')}</span>
              <Icon name="arrow" size={15} />
            </button>
          </div>
          {/* 先畫線，再填值：右欄的格線排到與左欄同高，空白仍是簿子的一部分 */}
          <div className="wb-hr-field" aria-hidden="true" />
        </section>
      </div>

      <Rule strong />

      <div className="wb-hr-grid">
        <section>
          <Heading>{t('dashboard:attendance.byDepartment')}</Heading>
          {/* 門檻要在看得到警示墨的地方說一次：解釋它的那句話在整個畫面之上 */}
          <ThresholdNote show={overall !== null} />
          <AttendanceRegister
            groups={attendance.data?.byDepartment}
            loading={attendance.isPending}
            baseline={overall}
            labelOf={labelOf}
            onSelect={(g) =>
              setDrillDown({
                dimension: DashboardDimension.DEPARTMENT,
                groupKey: g.key,
                label: labelOf(g.key),
              })
            }
          />
        </section>

        <section>
          <Heading>{t('dashboard:attendance.byShift')}</Heading>
          {/* 分組單位是「人 × 日」：不寫明的話，人數加總大於總人數看起來像算錯 */}
          <Text type="secondary">{t('dashboard:attendance.byShiftHint')}</Text>
          <ThresholdNote show={overall !== null} />
          <AttendanceRegister
            groups={attendance.data?.byShift}
            loading={attendance.isPending}
            baseline={overall}
            labelOf={shiftLabelOf}
            onSelect={(g) =>
              setDrillDown({
                dimension: DashboardDimension.SHIFT,
                groupKey: g.key,
                label: shiftLabelOf(g.key),
              })
            }
          />
        </section>

        <section className="wb-hr-col">
          <Heading>{t('dashboard:growth.heading')}</Heading>
          {/* 這張圖不跟著上方的期間走，必須說出它涵蓋的是哪一段，
              否則一頁上兩個時間範圍會被讀成同一個 */}
          <p
            className="wb-muted"
            style={{ fontSize: '0.6875rem', margin: '0 0 calc(var(--u) * 2)' }}
          >
            {interval === DashboardInterval.YEAR
              ? t('dashboard:growth.spanYears', { count: TREND_YEARS })
              : t('dashboard:growth.spanMonths', { count: TREND_MONTHS })}
          </p>
          <div style={{ marginBlockEnd: 'calc(var(--u) * 2)' }}>
            <Segmented<DashboardInterval>
              size="small"
              value={interval}
              options={[
                { label: t('dashboard:growth.byMonth'), value: DashboardInterval.MONTH },
                { label: t('dashboard:growth.byYear'), value: DashboardInterval.YEAR },
              ]}
              onChange={setInterval}
            />
          </div>
          <HeadcountTrend points={trend.data?.headcountTrend} loading={trend.isPending} />
          {/* 趨勢收斂成一行時，這一欄底下同樣要是簿子的格線而不是空紙 */}
          {(trend.data?.headcountTrend.length ?? 0) < 2 && (
            <div className="wb-hr-field" aria-hidden="true" />
          )}
        </section>
      </div>

      <Rule strong />

      <div className="wb-hr-grid wb-hr-grid--pair">
        <section>
          <Heading>{t('dashboard:composition.department')}</Heading>
          <Composition
            slices={workforce.data?.departmentComposition}
            loading={workforce.isPending}
            labelOf={labelOf}
          />
        </section>
        <section>
          <Heading>{t('dashboard:composition.gender')}</Heading>
          <Composition
            slices={workforce.data?.genderComposition}
            loading={workforce.isPending}
            labelOf={(key) => t('dashboard:gender.' + key, { defaultValue: key })}
          />
        </section>
      </div>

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
    </div>
  );
}

/** 名冊旁的門檻註記：警示墨出現在哪裡，規則就要寫在哪裡。 */
function ThresholdNote({ show }: { show: boolean }) {
  const { t } = useTranslation(['dashboard']);
  if (!show) return null;
  return (
    <p className="wb-muted" style={{ fontSize: '0.6875rem', margin: '0 0 calc(var(--u) * 2)' }}>
      {t('dashboard:exceptions.thresholdShort', { points: MATERIAL_GAP_POINTS })}
    </p>
  );
}

/** 人力橫幅：背景資訊，字級壓在帳冊列，不與例外爭主角。 */
function WorkforceBanner({
  data,
}: {
  data: Awaited<ReturnType<typeof dashboardApi.workforce>> | undefined;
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

  const items = [
    {
      label: t('dashboard:workforce.totalEmployees'),
      value: s ? String(s.totalEmployees) : '—',
      note: t('dashboard:workforce.totalEmployeesHint'),
    },
    {
      label: t('dashboard:workforce.employeesLeft'),
      value: s ? String(s.employeesLeft) : '—',
      note: t('dashboard:workforce.employeesLeftHint'),
    },
    {
      label: t('dashboard:workforce.attritionRate'),
      // null 表示期初與期末皆無人，顯示不適用而非 0
      value: !s
        ? '—'
        : s.attritionRate === null
          ? t('dashboard:notApplicable')
          : s.attritionRate.toFixed(2) + '%',
      note: t('dashboard:workforce.attritionRateHint'),
    },
    {
      label: t('dashboard:workforce.avgTenure'),
      value: s ? tenure(s.avgTenureMonths) : '—',
      note: t('dashboard:workforce.avgTenureHint'),
    },
  ];

  return (
    <div className="wb-hr-banner">
      {/* 兩行就好：契約把這條橫幅定在一個標題以內的高度，說明移到 title */}
      {items.map((i) => (
        <div className="wb-hr-banner-item" key={i.label} title={i.note}>
          <span className="wb-colhead">{i.label}</span>
          <span className="wb-hr-banner-value">{i.value}</span>
        </div>
      ))}
    </div>
  );
}

/**
 * 例外清單：每筆寫成一行可讀的句子，帶著低於基準的幅度與缺勤日數。
 * 沒有例外時的空狀態必須自己成立——那是這個構成最常出現的狀態之一。
 */
function ExceptionList({
  exceptions,
  loading,
  hasBaseline,
  onSelect,
}: {
  exceptions: Exception[];
  loading: boolean;
  hasBaseline: boolean;
  onSelect: (e: Exception) => void;
}) {
  const { t } = useTranslation(['dashboard']);

  if (loading) return <Spin />;
  if (!hasBaseline)
    return (
      <p className="wb-muted" style={{ fontSize: 'var(--t-record)' }}>
        {t('dashboard:empty')}
      </p>
    );
  // 有了門檻，這個狀態才真的會出現（原本以「低於平均」為準時幾乎不可能達成）。
  // 字級與色階與頁面其他空狀態一致：一行 ink-soft 的寬字距說明
  if (exceptions.length === 0)
    return (
      <p className="wb-muted" style={{ fontSize: 'var(--t-record)', letterSpacing: '0.06em' }}>
        {t('dashboard:exceptions.none', { points: MATERIAL_GAP_POINTS })}
      </p>
    );

  return (
    <div>
      {exceptions.map((e) => (
        <button
          type="button"
          className="wb-exc-line"
          key={e.dimension + ':' + e.group.key}
          onClick={() => onSelect(e)}
        >
          <span style={{ minInlineSize: 0 }}>
            <span className="wb-truncate" style={{ fontWeight: 600 }} title={e.label}>
              {e.label}
            </span>
            <span className="wb-muted" style={{ fontSize: '0.6875rem' }}>
              {t('dashboard:exceptions.detail', {
                dimension: t('dashboard:daily.' + e.dimension),
                absent: e.group.absentDays,
                headcount: e.group.headcount,
              })}
            </span>
          </span>
          <span className="wb-exc-gap">
            {t('dashboard:exceptions.below', { gap: e.gap.toFixed(1) })}
          </span>
          <span className="wb-exc-rate">{(e.group.rate ?? 0).toFixed(1)}%</span>
          <span className="wb-exc-drill" role="img" aria-label={t('dashboard:exceptions.drill')}>
            <Icon name="arrow" size={15} />
          </span>
        </button>
      ))}
    </div>
  );
}

/** 名冊：長條畫在列裡，依出勤率排序，基準線貫穿所有列。 */
function AttendanceRegister({
  groups,
  loading,
  baseline,
  labelOf,
  onSelect,
}: {
  groups: AttendanceGroup[] | undefined;
  loading: boolean;
  baseline: number | null;
  labelOf: (key: string) => string;
  onSelect: (group: AttendanceGroup) => void;
}) {
  const { t } = useTranslation(['dashboard']);
  const rows = useMemo(
    () => [...(groups ?? [])].sort((a, b) => (a.rate ?? 0) - (b.rate ?? 0)),
    [groups],
  );

  if (loading) return <Spin />;
  if (rows.length === 0)
    return (
      <p className="wb-muted" style={{ fontSize: 'var(--t-record)' }}>
        {t('dashboard:empty')}
      </p>
    );

  return (
    <div>
      {rows.map((g, i) => {
        const rate = g.rate ?? 0;
        // 與例外清單同一條門檻。若這裡仍用「低於平均」，警示墨會塗滿半數列，
        // 上方清單說某一組需要處理、下方名冊卻把差 0.1 點的也染紅，兩者互相拆台
        const below =
          baseline !== null && g.rate !== null && baseline - g.rate >= MATERIAL_GAP_POINTS;
        return (
          <button
            type="button"
            className="wb-reg-row"
            key={g.key}
            data-below={below}
            onClick={() => onSelect(g)}
            title={labelOf(g.key)}
          >
            <span className="wb-truncate" style={{ fontSize: 'var(--t-record)' }}>
              {labelOf(g.key)}
            </span>
            <span
              className="wb-reg-track"
              {...(baseline !== null ? { 'data-baseline': 'true' } : {})}
              style={
                baseline !== null
                  ? ({ '--baseline': baseline + '%' } as React.CSSProperties)
                  : undefined
              }
            >
              <span
                className="wb-reg-fill"
                style={{ '--w': rate + '%', '--i': i } as React.CSSProperties}
              />
            </span>
            <span className="wb-reg-value" style={{ fontSize: 'var(--t-record)' }}>
              {g.rate === null ? t('dashboard:notApplicable') : rate.toFixed(1) + '%'}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** 人數趨勢：折線走頁面的統計期間（規格要求全頁共用同一組期間）。 */
function HeadcountTrend({
  points,
  loading,
}: {
  points: { label: string; headcount: number }[] | undefined;
  loading: boolean;
}) {
  const { t } = useTranslation(['dashboard']);
  const rows = points ?? [];

  if (loading) return <Spin />;
  if (rows.length === 0)
    return (
      <p className="wb-muted" style={{ fontSize: 'var(--t-record)' }}>
        {t('dashboard:empty')}
      </p>
    );

  /*
   * 期間只涵蓋一個彙總區間時，折線沒有線可畫——一個孤點落在空白座標系裡
   * 看起來像圖表壞了。改以帳冊列陳述該期的人數並說明原因。
   * （規格要求全頁共用同一組期間，因此這裡不能自行拉長區間。）
   */
  if (rows.length === 1) {
    const only = rows[0]!;
    return (
      <p style={{ fontSize: 'var(--t-record)', marginBlockStart: 'calc(var(--u) * 2)' }}>
        {t('dashboard:growth.single', { count: only.headcount, label: only.label })}
      </p>
    );
  }

  return (
    <ResponsiveContainer width="100%" height={240}>
      <LineChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
        {/* 格線退到劃線的輕階；座標軸不畫軸線，與帳冊一致 */}
        <XAxis
          dataKey="label"
          tick={{ fontSize: 11, fill: '#5a6473' }}
          axisLine={{ stroke: '#c3bfb5' }}
          tickLine={false}
        />
        <YAxis
          allowDecimals={false}
          width={44}
          tick={{ fontSize: 11, fill: '#5a6473' }}
          axisLine={false}
          tickLine={false}
        />
        <Tooltip
          contentStyle={{
            background: '#1d2b3a',
            border: 0,
            borderRadius: 0,
            fontSize: 13,
          }}
          labelStyle={{ color: '#9aa8bb' }}
          // Recharts 的項目文字預設吃該序列的顏色，而這個世界的序列色就是墨色，
          // 落在墨色的提示框上等於看不見。文字一律走文字色，不跟著序列走
          itemStyle={{ color: '#e8e6e0' }}
          formatter={(v) => [String(v), t('dashboard:growth.headcount')]}
        />
        <Line
          type="linear"
          dataKey="headcount"
          stroke="#1d2b3a"
          strokeWidth={2}
          dot={{ r: 3, fill: '#1d2b3a', stroke: '#1d2b3a' }}
          activeDot={{ r: 5 }}
          isAnimationActive={false}
        />
      </LineChart>
    </ResponsiveContainer>
  );
}

/**
 * 組成：環圈承載比例，排序清單承載身分。
 *
 * 13 個部門無法以色相區分，而這個世界也沒有分類色可用；因此環圈的切片以墨階
 * 依大小遞減、彼此以紙色間隙分開，名稱與人數一律寫在旁邊的清單上。
 */
function Composition({
  slices,
  loading,
  labelOf,
}: {
  slices: { key: string; count: number; percentage: number }[] | undefined;
  loading: boolean;
  labelOf: (key: string) => string;
}) {
  const { t } = useTranslation(['dashboard']);
  const rows = useMemo(
    () =>
      (slices ?? [])
        .filter((s) => s.count > 0)
        .map((s) => ({ ...s, name: labelOf(s.key) }))
        .sort((a, b) => b.count - a.count),
    [slices, labelOf],
  );

  if (loading) return <Spin />;
  if (rows.length === 0)
    return (
      <p className="wb-muted" style={{ fontSize: 'var(--t-record)' }}>
        {t('dashboard:empty')}
      </p>
    );

  return (
    <div>
      <ResponsiveContainer width="100%" height={168}>
        <PieChart>
          <Pie
            data={rows}
            dataKey="count"
            nameKey="name"
            innerRadius="58%"
            outerRadius="86%"
            paddingAngle={2}
            stroke="#e8e6e0"
            strokeWidth={2}
            isAnimationActive={false}
          >
            {rows.map((r, i) => (
              <Cell key={r.key} fill={rampStep(i, rows.length)} />
            ))}
          </Pie>
          <Tooltip
            contentStyle={{
              background: '#1d2b3a',
              border: 0,
              borderRadius: 0,
              fontSize: 13,
            }}
            // 切片的墨階本身就是深墨，項目文字若跟著序列色走，
            // 深色切片的提示框會變成一塊沒有字的墨方塊
            itemStyle={{ color: '#e8e6e0' }}
            labelStyle={{ color: '#9aa8bb' }}
            formatter={(value, _name, entry) => {
              const slice = entry?.payload as { percentage?: number; name?: string } | undefined;
              return [`${value} (${slice?.percentage ?? 0}%)`, slice?.name ?? ''];
            }}
          />
        </PieChart>
      </ResponsiveContainer>
      <div className="wb-hr-slices">
        {rows.map((r, i) => (
          <div className="wb-hr-slice" key={r.key}>
            <span className="wb-hr-swatch" style={{ background: rampStep(i, rows.length) }} />
            <span className="wb-truncate" title={r.name}>
              {r.name}
            </span>
            <span className="wb-hr-slice-value">
              {t('dashboard:composition.people', { count: r.count })} · {r.percentage}%
            </span>
          </div>
        ))}
      </div>
    </div>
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
  selection: Selection | null;
  departmentOptions: AttendanceGroup[];
  shiftOptions: AttendanceGroup[];
  labelOf: (key: string) => string;
  onChange: (s: Selection | null) => void;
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
      title={selection?.label || t('dashboard:daily.heading')}
      destroyOnClose
    >
      <Space direction="vertical" size="middle" style={{ width: '100%' }}>
        <Space wrap>
          <span className="wb-colhead">{t('dashboard:daily.dimension')}</span>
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
