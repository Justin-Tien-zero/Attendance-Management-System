import {
  Role,
  SHIFT_ASSIGNMENT_BATCH_MAX,
  type ShiftRosterCell,
  type ShiftRosterMember,
  type ShiftRosterResponse,
} from '@ams/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Empty, Input, Select, Space, Spin, Typography } from 'antd';
import dayjs from 'dayjs';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { shiftsApi } from '../../api/shifts';
import { useAuth } from '../../auth/AuthContext';
import { MonthPicker } from '../../components/MonthPicker';
import { Heading } from '../../components/ledger';
import { describeError } from '../../lib/errors';

const { Text } = Typography;

/** 「回到基本班別」在選單中的值。 */
const REVERT = '__base__';

const cellKey = (userId: string, date: string) => `${userId}|${date}`;

interface Violation {
  userId: string;
  name: string;
  date: string;
  from: string;
  to: string;
}

/**
 * 找出相鄰兩個工作日構成禁止組合者。
 *
 * 與伺服端同一條規則：兩天都是工作日且日期相鄰才檢核。這裡只用來在送出前提示，
 * 伺服端仍會以權威資料重新檢核，兩邊不一致時以伺服端為準。
 */
function findViolations(
  members: ShiftRosterMember[],
  forbidden: Set<string>,
  codeOf: (scheduleId: string) => string,
  scheduleOf: (member: ShiftRosterMember, cell: ShiftRosterCell) => string,
  onlyKeys?: Set<string>,
): Violation[] {
  const out: Violation[] = [];
  for (const m of members) {
    for (let i = 1; i < m.cells.length; i++) {
      const prev = m.cells[i - 1]!;
      const next = m.cells[i]!;
      if (!prev.isWorkingDay || !next.isWorkingDay) continue;
      if (dayjs(prev.date).add(1, 'day').format('YYYY-MM-DD') !== next.date) continue;
      if (
        onlyKeys &&
        !onlyKeys.has(cellKey(m.userId, prev.date)) &&
        !onlyKeys.has(cellKey(m.userId, next.date))
      ) {
        continue;
      }
      const from = scheduleOf(m, prev);
      const to = scheduleOf(m, next);
      if (forbidden.has(`${from}>${to}`)) {
        out.push({
          userId: m.userId,
          name: m.name,
          date: next.date,
          from: codeOf(from),
          to: codeOf(to),
        });
      }
    }
  }
  return out;
}

/**
 * 部門排班表：成員 × 日期，選取格子後一次指定班別。
 *
 * 一次套用的所有格子是同一批：伺服端整批檢核、整批生效或整批拒絕。
 */
export function ShiftRosterPage() {
  const { t } = useTranslation(['shift', 'common']);
  const { message } = App.useApp();
  const { user } = useAuth();
  const qc = useQueryClient();
  const isAdmin = user?.role === Role.ADMIN;

  const now = dayjs();
  const [ym, setYm] = useState({ year: now.year(), month: now.month() + 1 });
  const [departmentId, setDepartmentId] = useState<string>();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [anchor, setAnchor] = useState<{ row: number; col: number } | null>(null);
  const [target, setTarget] = useState<string>();
  const [reason, setReason] = useState('');

  const departments = useQuery({
    queryKey: ['shifts', 'editable-departments'],
    queryFn: shiftsApi.editableDepartments,
  });
  useEffect(() => {
    if (!departmentId && departments.data?.length) setDepartmentId(departments.data[0]!.id);
  }, [departments.data, departmentId]);

  const monthStart = dayjs(new Date(ym.year, ym.month - 1, 1));
  const from = monthStart.format('YYYY-MM-DD');
  const to = monthStart.endOf('month').format('YYYY-MM-DD');
  // 前後各多查一天但不顯示：月底與下月初、月初與上月底也是相鄰的兩天，
  // 少了這兩天，送出前的銜接提示會漏掉跨月的違規
  const roster = useQuery({
    queryKey: ['shifts', 'roster', departmentId, from, to],
    queryFn: () =>
      shiftsApi.roster({
        departmentId: departmentId!,
        from: monthStart.subtract(1, 'day').format('YYYY-MM-DD'),
        to: monthStart.endOf('month').add(1, 'day').format('YYYY-MM-DD'),
      }),
    enabled: !!departmentId,
  });
  /** 畫面上的格子只含本月；銜接檢核仍使用含前後一天的完整資料 */
  const visible = (m: ShiftRosterMember) => m.cells.filter((c) => c.date >= from && c.date <= to);

  // 換部門或換月份時，原本的選取已不在畫面上，留著只會在送出時帶出看不見的格子
  useEffect(() => {
    setSelected(new Set());
    setAnchor(null);
  }, [departmentId, from]);

  const data: ShiftRosterResponse | undefined = roster.data;
  const scheduleCode = useMemo(() => {
    const map = new Map((data?.schedules ?? []).map((s) => [s.id, s.code ?? s.name]));
    return (id: string) => map.get(id) ?? '?';
  }, [data]);
  const forbidden = useMemo(
    () =>
      new Set(
        (data?.forbiddenTransitions ?? []).map((r) => `${r.fromScheduleId}>${r.toScheduleId}`),
      ),
    [data],
  );

  /** 不可調整的原因。非管理者的本人列整列鎖定，與伺服端「不可調整自己」一致。 */
  const lockOf = (m: ShiftRosterMember, c: ShiftRosterCell) =>
    !isAdmin && m.userId === user?.id ? 'self' : c.lockedReason;

  const existingViolations = useMemo(
    () =>
      data ? findViolations(data.members, forbidden, scheduleCode, (_m, c) => c.scheduleId) : [],
    [data, forbidden, scheduleCode],
  );
  const violationKeys = useMemo(
    () => new Set(existingViolations.map((v) => cellKey(v.userId, v.date))),
    [existingViolations],
  );

  const proposedViolations = useMemo(() => {
    if (!data || !target || selected.size === 0) return [];
    return findViolations(
      data.members,
      forbidden,
      scheduleCode,
      (m, c) =>
        selected.has(cellKey(m.userId, c.date))
          ? target === REVERT
            ? m.baseScheduleId
            : target
          : c.scheduleId,
      selected,
    );
  }, [data, forbidden, scheduleCode, selected, target]);

  const toggle = (row: number, col: number, shift: boolean) => {
    if (!data) return;
    const next = new Set(selected);
    if (shift && anchor) {
      // 以錨點與目前格為對角，選取整個矩形中可調整的格子
      const [r0, r1] = [Math.min(anchor.row, row), Math.max(anchor.row, row)];
      const [c0, c1] = [Math.min(anchor.col, col), Math.max(anchor.col, col)];
      for (let r = r0; r <= r1; r++) {
        const m = data.members[r]!;
        for (let c = c0; c <= c1; c++) {
          const cell = visible(m)[c]!;
          if (!lockOf(m, cell)) next.add(cellKey(m.userId, cell.date));
        }
      }
    } else {
      const m = data.members[row]!;
      const key = cellKey(m.userId, visible(m)[col]!.date);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      setAnchor({ row, col });
    }
    setSelected(next);
  };

  const selectRow = (m: ShiftRosterMember) => {
    const next = new Set(selected);
    for (const c of visible(m)) if (!lockOf(m, c)) next.add(cellKey(m.userId, c.date));
    setSelected(next);
  };

  const apply = useMutation({
    mutationFn: () =>
      shiftsApi.assign({
        items: [...selected].map((key) => {
          const [userId, date] = key.split('|') as [string, string];
          return { userId, date, workScheduleId: target === REVERT ? null : target! };
        }),
        reason: reason.trim() || undefined,
      }),
    onSuccess: (res) => {
      if (res.changed > 0) message.success(t('shift:roster.saved', { count: res.changed }));
      else message.info(t('shift:roster.unchanged'));
      setSelected(new Set());
      setReason('');
      void qc.invalidateQueries({ queryKey: ['shifts', 'roster'] });
      void qc.invalidateQueries({ queryKey: ['working-days'] });
    },
    onError: (err) => message.error(describeError(t, err)),
  });

  const weekday = (date: string) => dayjs(date).format('dd');

  if (departments.isSuccess && departments.data.length === 0) {
    return (
      <div className="wb-shifts">
        <Heading level={1}>{t('shift:roster.title')}</Heading>
        <Alert type="info" message={t('shift:roster.noDepartments')} />
      </div>
    );
  }

  return (
    <div className="wb-shifts">
      <div>
        <Heading level={1}>{t('shift:roster.title')}</Heading>
        <Text type="secondary">{t('shift:roster.subtitle')}</Text>
      </div>

      <Space wrap className="wb-roster-filters">
        <Select
          aria-label={t('shift:roster.department')}
          style={{ minWidth: 200 }}
          loading={departments.isPending}
          value={departmentId}
          onChange={setDepartmentId}
          options={(departments.data ?? []).map((d) => ({ value: d.id, label: d.name }))}
        />
        <MonthPicker value={ym} onChange={setYm} />
      </Space>

      {roster.error && <Alert type="error" message={describeError(t, roster.error)} />}

      {existingViolations.length > 0 && (
        <Alert
          type="info"
          message={t('shift:roster.existingWarningTitle')}
          description={
            <ul className="wb-roster-violations">
              {existingViolations.map((v) => (
                <li key={cellKey(v.userId, v.date)}>{t('shift:roster.violation', { ...v })}</li>
              ))}
            </ul>
          }
        />
      )}

      <Text type="secondary" className="wb-roster-hint">
        {t('shift:roster.hint')}
      </Text>

      <Spin spinning={roster.isFetching}>
        {data && data.members.length === 0 ? (
          <Empty description={t('shift:roster.empty')} image={Empty.PRESENTED_IMAGE_SIMPLE} />
        ) : (
          <div className="wb-roster-scroll">
            <table className="wb-roster">
              <thead>
                <tr>
                  <th scope="col" className="wb-roster-member">
                    {t('shift:roster.member')}
                  </th>
                  <th scope="col" className="wb-roster-base">
                    {t('shift:roster.baseShift')}
                  </th>
                  {data?.members[0] &&
                    visible(data.members[0]).map((c) => (
                      <th
                        scope="col"
                        key={c.date}
                        data-weekend={[0, 6].includes(dayjs(c.date).day()) ? 'true' : undefined}
                      >
                        <span className="wb-roster-dnum">{dayjs(c.date).date()}</span>
                        <span className="wb-roster-dow">{weekday(c.date)}</span>
                      </th>
                    ))}
                </tr>
              </thead>
              <tbody>
                {data?.members.map((m, row) => (
                  <tr key={m.userId}>
                    <th scope="row" className="wb-roster-member">
                      <button
                        type="button"
                        className="wb-roster-name"
                        onClick={() => selectRow(m)}
                        title={m.employeeNo}
                      >
                        {m.name}
                      </button>
                    </th>
                    <td className="wb-roster-base">
                      {m.baseScheduleCode ?? scheduleCode(m.baseScheduleId)}
                    </td>
                    {visible(m).map((c, col) => {
                      const key = cellKey(m.userId, c.date);
                      const lock = lockOf(m, c);
                      const label = c.isWorkingDay
                        ? (c.scheduleCode ?? scheduleCode(c.scheduleId))
                        : t('shift:roster.dayOff');
                      const lockText = lock ? t(`shift:roster.locked.${lock}`) : undefined;
                      return (
                        <td key={c.date}>
                          <button
                            type="button"
                            className="wb-roster-cell"
                            disabled={!!lock}
                            aria-pressed={selected.has(key)}
                            aria-label={`${m.name} ${c.date} ${label}${c.isAdjusted ? ' ' + t('shift:roster.adjusted') : ''}${lockText ? ' — ' + lockText : ''}`}
                            title={lockText ?? c.holidayName ?? undefined}
                            data-off={!c.isWorkingDay ? 'true' : undefined}
                            data-adjusted={c.isAdjusted ? 'true' : undefined}
                            data-violation={violationKeys.has(key) ? 'true' : undefined}
                            onClick={(e) => toggle(row, col, e.shiftKey)}
                          >
                            {label}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Spin>

      {/* 動作列與送出前的提示一起釘在底緣：提示放在動作列之下會落到視窗外 */}
      <div className="wb-roster-dock" data-active={selected.size > 0 ? 'true' : undefined}>
        {proposedViolations.length > 0 && (
          <Alert
            type="info"
            message={t('shift:roster.warningTitle')}
            description={
              <ul className="wb-roster-violations">
                {proposedViolations.map((v) => (
                  <li key={cellKey(v.userId, v.date)}>{t('shift:roster.violation', { ...v })}</li>
                ))}
              </ul>
            }
          />
        )}
        <div className="wb-roster-toolbar">
          <Text strong>{t('shift:roster.selected', { count: selected.size })}</Text>
          <Select
            aria-label={t('shift:roster.assignTo')}
            placeholder={t('shift:roster.assignTo')}
            style={{ minWidth: 200 }}
            value={target}
            onChange={setTarget}
            options={[
              ...(data?.schedules ?? []).map((s) => ({
                value: s.id,
                label: `${s.code ?? s.name} ${s.startTime}–${s.endTime}`,
              })),
              { value: REVERT, label: t('shift:roster.revert') },
            ]}
          />
          <Input
            aria-label={t('shift:roster.reason')}
            placeholder={t('shift:roster.reason')}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            style={{ maxWidth: 280 }}
          />
          <Button
            type="primary"
            loading={apply.isPending}
            disabled={!target || selected.size === 0 || selected.size > SHIFT_ASSIGNMENT_BATCH_MAX}
            onClick={() => apply.mutate()}
          >
            {t('shift:roster.apply')}
          </Button>
          <Button disabled={selected.size === 0} onClick={() => setSelected(new Set())}>
            {t('shift:roster.clearSelection')}
          </Button>
        </div>
      </div>
    </div>
  );
}
