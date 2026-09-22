import { ClockCircleOutlined, LoginOutlined, LogoutOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Card, Col, Progress, Row, Space, Statistic, Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { approvalsApi } from '../api/approvals';
import { attendanceApi } from '../api/attendance';
import { balancesApi } from '../api/balances';
import { useAuth } from '../auth/AuthContext';
import { AttendanceStatusTag } from '../components/StatusTag';
import { describeError } from '../lib/errors';
import { fmtMinutes, fmtTime, leaveTypeLabel } from '../lib/format';

/** 首頁：打卡卡片、待簽件數、假別餘額摘要。 */
export function DashboardPage() {
  const { t } = useTranslation(['attendance', 'leave', 'approval', 'common']);
  const { message } = App.useApp();
  const { user } = useAuth();
  const qc = useQueryClient();

  const today = useQuery({
    queryKey: ['attendance', 'today'],
    queryFn: attendanceApi.today,
    refetchInterval: 60_000,
  });
  const balances = useQuery({ queryKey: ['balances', 'me'], queryFn: balancesApi.mine });
  const pending = useQuery({
    queryKey: ['approvals', 'pending-count'],
    queryFn: approvalsApi.pendingCount,
  });

  const onDone = () => {
    message.success(t('attendance:clock.success'));
    void qc.invalidateQueries({ queryKey: ['attendance'] });
  };
  const onFail = (err: unknown) => message.error(describeError(t, err));
  const clockIn = useMutation({
    mutationFn: attendanceApi.clockIn,
    onSuccess: onDone,
    onError: onFail,
  });
  const clockOut = useMutation({
    mutationFn: attendanceApi.clockOut,
    onSuccess: onDone,
    onError: onFail,
  });

  const s = today.data;

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Typography.Title level={3} style={{ margin: 0 }}>
        {user?.name}
      </Typography.Title>

      <Row gutter={[16, 16]}>
        <Col xs={24} lg={10}>
          <Card
            title={
              <Space>
                <ClockCircleOutlined />
                {t('attendance:clock.title')}
              </Space>
            }
            loading={today.isLoading}
          >
            {s && (
              <Space direction="vertical" size="middle" style={{ width: '100%' }}>
                <Typography.Text type="secondary">{s.workDate}</Typography.Text>
                {!s.isWorkingDay && (
                  <Typography.Text type="warning">
                    {t('attendance:clock.nonWorkingDay')}
                  </Typography.Text>
                )}
                {s.clockInAt && (
                  <div>{t('attendance:clock.clockedInAt', { time: fmtTime(s.clockInAt) })}</div>
                )}
                {s.clockOutAt && (
                  <div>{t('attendance:clock.clockedOutAt', { time: fmtTime(s.clockOutAt) })}</div>
                )}
                {s.status && <AttendanceStatusTag status={s.status} />}
                {s.workMinutes !== null && (
                  <div>
                    {t('attendance:clock.workMinutes')}: {fmtMinutes(t, s.workMinutes)}
                  </div>
                )}

                {s.nextAction === 'clock_in' && (
                  <Button
                    type="primary"
                    size="large"
                    icon={<LoginOutlined />}
                    block
                    loading={clockIn.isPending}
                    onClick={() => clockIn.mutate()}
                  >
                    {t('attendance:clock.clockIn')}
                  </Button>
                )}
                {s.nextAction === 'clock_out' && (
                  <Button
                    type="primary"
                    size="large"
                    icon={<LogoutOutlined />}
                    block
                    loading={clockOut.isPending}
                    onClick={() => clockOut.mutate()}
                  >
                    {t('attendance:clock.clockOut')}
                  </Button>
                )}
                {s.nextAction === null && (
                  <Typography.Text type="success">{t('attendance:clock.done')}</Typography.Text>
                )}
              </Space>
            )}
          </Card>
        </Col>

        <Col xs={24} lg={14}>
          <Row gutter={[16, 16]}>
            <Col xs={24} sm={12}>
              <Card>
                <Link to="/approvals">
                  <Statistic title={t('approval:title')} value={pending.data ?? 0} />
                </Link>
              </Card>
            </Col>
            {(balances.data ?? []).map((b) => (
              <Col xs={24} sm={12} key={b.leaveTypeId}>
                <Card>
                  <Statistic
                    title={leaveTypeLabel(t, b.leaveTypeCode)}
                    value={b.availableDays}
                    suffix={t('common:unit.days', { count: 0 }).replace(/d+s*/, '').trim()}
                  />
                  <Progress
                    percent={
                      b.grantedMinutes
                        ? Math.round(((b.grantedMinutes - b.usedMinutes) / b.grantedMinutes) * 100)
                        : 0
                    }
                    size="small"
                    showInfo={false}
                  />
                  {b.nextExpiryAt && (
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      {t('leave:balance.nextExpiry', {
                        minutes: fmtMinutes(t, b.nextExpiryMinutes ?? 0),
                        date: b.nextExpiryAt,
                      })}
                    </Typography.Text>
                  )}
                </Card>
              </Col>
            ))}
          </Row>
        </Col>
      </Row>
    </Space>
  );
}
