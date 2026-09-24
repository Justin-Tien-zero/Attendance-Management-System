import { Role, type AttendanceSummary, type DailyAttendanceRow } from '@ams/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { App, Button, Card, Col, Row, Space, Statistic, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { reportsApi } from '../../api/reports';
import { useAuth } from '../../auth/AuthContext';
import { MonthPicker } from '../../components/MonthPicker';
import { AttendanceStatusTag } from '../../components/StatusTag';
import { UserSelect } from '../../components/UserSelect';
import { describeError } from '../../lib/errors';
import { fmtDate, fmtMinutes, fmtTime, leaveTypeLabel } from '../../lib/format';

/** 個人月度出勤報表：摘要統計 + 逐日明細；管理者可切換查看他人。 */
export function MonthlyReportPage() {
  const { t } = useTranslation(['report', 'attendance', 'leave', 'overtime', 'common']);
  const { message } = App.useApp();
  const { user } = useAuth();
  const now = dayjs();
  const [ym, setYm] = useState({ year: now.year(), month: now.month() + 1 });
  const [userId, setUserId] = useState<string | undefined>();
  const isAdmin = user?.role === Role.ADMIN;

  const params = { ...ym, userId };
  const q = useQuery({
    queryKey: ['reports', 'monthly', params],
    queryFn: () => reportsApi.monthly(params),
  });
  const exp = useMutation({
    mutationFn: () => reportsApi.exportMonthly(params),
    onError: (err) => message.error(describeError(t, err)),
  });

  const s: AttendanceSummary | undefined = q.data?.summary;
  const stats: { key: keyof AttendanceSummary; render: (v: number) => string }[] = [
    { key: 'expectedDays', render: (v) => t('common:unit.days', { count: v }) },
    { key: 'attendedDays', render: (v) => t('common:unit.days', { count: v }) },
    { key: 'workMinutes', render: (v) => fmtMinutes(t, v) },
    {
      key: 'lateCount',
      render: (v) =>
        `${t('attendance:summary.times', { count: v })} / ${fmtMinutes(t, s?.lateMinutes ?? 0)}`,
    },
    {
      key: 'earlyLeaveCount',
      render: (v) =>
        `${t('attendance:summary.times', { count: v })} / ${fmtMinutes(t, s?.earlyLeaveMinutes ?? 0)}`,
    },
    { key: 'missingPunchDays', render: (v) => t('common:unit.days', { count: v }) },
    { key: 'absentDays', render: (v) => t('common:unit.days', { count: v }) },
    { key: 'correctedDays', render: (v) => t('attendance:summary.times', { count: v }) },
    { key: 'leaveMinutes', render: (v) => fmtMinutes(t, v) },
    { key: 'overtimeMinutes', render: (v) => fmtMinutes(t, v) },
  ];

  const columns: ColumnsType<DailyAttendanceRow> = [
    {
      title: t('common:field.date'),
      dataIndex: 'date',
      render: (v: string) => `${fmtDate(v)} ${t('common:weekday.' + dayjs(v).day())}`,
    },
    {
      title: t('report:workingDay'),
      render: (_, d) =>
        d.isWorkingDay ? (
          <Tag color="blue">{t('report:workingDay')}</Tag>
        ) : (
          <Tag>{d.holidayName ?? t('report:holiday')}</Tag>
        ),
    },
    {
      title: t('attendance:clock.clockIn'),
      dataIndex: 'clockInAt',
      render: (v: string | null) => (v ? fmtTime(v) : '-'),
    },
    {
      title: t('attendance:clock.clockOut'),
      dataIndex: 'clockOutAt',
      render: (v: string | null) => (v ? fmtTime(v) : '-'),
    },
    {
      title: t('attendance:clock.workMinutes'),
      dataIndex: 'workMinutes',
      render: (v: number | null) => (v != null ? fmtMinutes(t, v) : '-'),
    },
    {
      title: t('common:field.status'),
      render: (_, d) =>
        d.isWorkingDay || d.clockInAt ? (
          <Space size={4}>
            <AttendanceStatusTag status={d.status} />
            {d.isCorrected && <Tag color="blue">{t('attendance:missingPunch.corrected')}</Tag>}
          </Space>
        ) : (
          '-'
        ),
    },
    {
      title: t('common:nav.leaves'),
      render: (_, d) =>
        d.leaveRequestId ? (
          <Link to={'/leaves/' + d.leaveRequestId}>
            {leaveTypeLabel(t, d.leaveTypeCode ?? '')} {fmtMinutes(t, d.leaveMinutes)}
          </Link>
        ) : (
          '-'
        ),
    },
    {
      title: t('common:nav.overtimes'),
      render: (_, d) =>
        d.overtimeRequestId ? (
          <Link to={'/overtimes/' + d.overtimeRequestId}>{fmtMinutes(t, d.overtimeMinutes)}</Link>
        ) : (
          '-'
        ),
    },
  ];

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Space style={{ justifyContent: 'space-between', width: '100%' }} wrap>
        <Typography.Title level={3} style={{ margin: 0 }}>
          {t('report:monthly')}
        </Typography.Title>
        <Space wrap>
          <MonthPicker value={ym} onChange={setYm} />
          {isAdmin && (
            <UserSelect
              style={{ width: 240 }}
              placeholder={t('common:field.name')}
              value={userId}
              onChange={setUserId}
            />
          )}
          <Button
            onClick={() => exp.mutate()}
            loading={exp.isPending}
            title={t('report:exportHint')}
          >
            {t('common:action.export')}
          </Button>
        </Space>
      </Space>

      <Card
        loading={q.isLoading}
        title={
          s
            ? `${s.userName} (${s.employeeNo})${s.departmentName ? ' · ' + s.departmentName : ''}`
            : undefined
        }
      >
        <Row gutter={[16, 16]}>
          {stats.map(({ key, render }) => (
            <Col xs={12} sm={8} md={6} lg={4} key={key}>
              <Statistic
                title={t('attendance:summary.' + key)}
                value={s ? render(s[key] as number) : '-'}
              />
            </Col>
          ))}
        </Row>
        {s && Object.keys(s.leaveMinutesByType).length > 0 && (
          <Space wrap style={{ marginTop: 16 }}>
            {Object.entries(s.leaveMinutesByType).map(([code, m]) => (
              <Tag key={code}>
                {leaveTypeLabel(t, code)}: {fmtMinutes(t, m)}
              </Tag>
            ))}
            <Tag color="purple">
              {t('overtime:compensation.comp_off')}: {fmtMinutes(t, s.overtimeCompOffMinutes)}
            </Tag>
            <Tag color="purple">
              {t('overtime:compensation.payment')}: {fmtMinutes(t, s.overtimePaymentMinutes)}
            </Tag>
          </Space>
        )}
      </Card>

      <Card title={t('report:daily')}>
        <Table
          rowKey="date"
          size="small"
          loading={q.isLoading}
          columns={columns}
          dataSource={q.data?.days ?? []}
          pagination={false}
          scroll={{ x: 900 }}
        />
      </Card>
    </Space>
  );
}
