import { timeToMinutes } from '@ams/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { App } from 'antd';
import dayjs from 'dayjs';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { approvalsApi } from '../api/approvals';
import { attendanceApi } from '../api/attendance';
import { balancesApi } from '../api/balances';
import { calendarApi } from '../api/calendar';
import { useAuth } from '../auth/AuthContext';
import {
  Heading,
  MarginEntry,
  SignatureField,
  Stamp,
  WatchScale,
  type ScaleMark,
} from '../components/ledger';
import { describeError } from '../lib/errors';
import { fmtMinutes, fmtTime, leaveTypeLabel } from '../lib/format';
import { APP_TIMEZONE } from '../i18n';

/**
 * 首頁：攤開的值更簿。
 *
 * 左頁是今天這一更的時間刻度，右頁是戳記塊與簽名欄。待簽件數與假別餘額是
 * 右頁下緣的邊欄條目，不是卡片。整頁只有一個主要動作：蓋下戳記。
 */

/** 跨日班的下班時刻小於上班時刻，跨度要繞過午夜。 */
function spanOf(startMinute: number, endMinute: number): number {
  return endMinute > startMinute ? endMinute - startMinute : 1440 - startMinute + endMinute;
}

/** 某個時間點落在這一更的第幾分鐘。跨日班同樣繞過午夜。 */
function offsetOf(iso: string, startMinute: number): number {
  const local = dayjs(iso).tz(APP_TIMEZONE);
  const minute = local.hour() * 60 + local.minute();
  return minute >= startMinute ? minute - startMinute : 1440 - startMinute + minute;
}

export function DashboardPage() {
  const { t } = useTranslation(['attendance', 'leave', 'approval', 'admin', 'common']);
  const { message } = App.useApp();
  const { user } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  // 剛蓋下的那一點才暈開；重新整理後不再播放
  const freshMark = useRef<string | null>(null);

  const today = useQuery({
    queryKey: ['attendance', 'today'],
    queryFn: attendanceApi.today,
    refetchInterval: 60_000,
  });
  const workDate = today.data?.workDate;
  const shift = useQuery({
    queryKey: ['working-days', workDate],
    queryFn: () => calendarApi.workingDays(workDate!, workDate!),
    enabled: !!workDate,
    select: (items) => items[0],
  });
  const balances = useQuery({ queryKey: ['balances', 'me'], queryFn: balancesApi.mine });
  const pending = useQuery({
    queryKey: ['approvals', 'pending-count'],
    queryFn: approvalsApi.pendingCount,
  });

  const onDone = (which: 'in' | 'out') => () => {
    freshMark.current = which;
    message.success(t('attendance:clock.success'));
    void qc.invalidateQueries({ queryKey: ['attendance'] });
  };
  const onFail = (err: unknown) => message.error(describeError(t, err));
  const clockIn = useMutation({
    mutationFn: attendanceApi.clockIn,
    onSuccess: onDone('in'),
    onError: onFail,
  });
  const clockOut = useMutation({
    mutationFn: attendanceApi.clockOut,
    onSuccess: onDone('out'),
    onError: onFail,
  });

  const s = today.data;
  const w = shift.data;

  // 刻度的座標系：一律以班次起點為 0
  const startMinute = w ? timeToMinutes(w.shiftStartTime) : 0;
  const span = w ? spanOf(startMinute, timeToMinutes(w.shiftEndTime)) : 0;
  const now = dayjs().tz(APP_TIMEZONE);
  const nowOffset = w ? offsetOf(now.toISOString(), startMinute) : null;

  const marks: ScaleMark[] = [];
  if (s?.clockInAt && w) {
    marks.push({
      atMinute: offsetOf(s.clockInAt, startMinute),
      label: t('attendance:clock.clockIn'),
      time: fmtTime(s.clockInAt),
      fresh: freshMark.current === 'in',
    });
  }
  if (s?.clockOutAt && w) {
    marks.push({
      atMinute: offsetOf(s.clockOutAt, startMinute),
      label: t('attendance:clock.clockOut'),
      time: fmtTime(s.clockOutAt),
      fresh: freshMark.current === 'out',
    });
  }

  const stamp = (() => {
    if (!s) return null;
    if (s.nextAction === 'clock_in') {
      return (
        <Stamp
          label={t('attendance:clock.clockIn')}
          serial={s.workDate}
          caption={now.format('HH:mm')}
          busy={clockIn.isPending}
          onClick={() => clockIn.mutate()}
        />
      );
    }
    if (s.nextAction === 'clock_out') {
      return (
        <Stamp
          label={t('attendance:clock.clockOut')}
          serial={s.workDate}
          caption={now.format('HH:mm')}
          busy={clockOut.isPending}
          onClick={() => clockOut.mutate()}
        />
      );
    }
    return <Stamp label={t('attendance:clock.done')} serial={s.workDate} signed disabled />;
  })();

  return (
    <>
      <Heading level={1}>{user?.name}</Heading>

      <div className="wb-spread">
        {/* 左頁：這一更的時間刻度 */}
        <section className="wb-spread-deck wb-deck">
          {/* 日期自己站得住，上方不掛小標 */}
          <div className="wb-spread-datum">
            <span className="wb-readout">{s?.workDate ?? ''}</span>
            {s && !s.isWorkingDay && (
              <span className="wb-muted">{t('attendance:clock.nonWorkingDay')}</span>
            )}
          </div>

          {w && span > 0 ? (
            <>
              {/* 這一更的班次事實。首頁原本看不到這些，得切到班表頁才查得出來。
                  它寫在刻度上方而不是格線之間：打卡註記釘在時刻上，會壓到同一欄的任何文字 */}
              <dl className="wb-shiftfacts">
                <div>
                  <dt className="wb-colhead">{t('admin:schedules.dailyWorkMinutes')}</dt>
                  <dd>{fmtMinutes(t, w.expectedWorkMinutes)}</dd>
                </div>
                <div>
                  <dt className="wb-colhead">{t('admin:schedules.breakWindow')}</dt>
                  <dd>
                    {w.breakStartTime && w.breakEndTime
                      ? `${w.breakStartTime} – ${w.breakEndTime}`
                      : t('admin:schedules.noBreak')}
                  </dd>
                </div>
                {w.holidayName && (
                  <div>
                    <dt className="wb-colhead">{t('common:nav.holidays')}</dt>
                    <dd>{w.holidayName}</dd>
                  </div>
                )}
              </dl>
              <WatchScale
                spanMinutes={span}
                breakFrom={w.breakStartTime ? timeToMinutes(w.breakStartTime) - startMinute : null}
                breakTo={w.breakEndTime ? timeToMinutes(w.breakEndTime) - startMinute : null}
                nowMinute={nowOffset}
                marks={marks}
                startLabel={w.shiftStartTime}
                endLabel={w.shiftEndTime}
              />
            </>
          ) : (
            <div className="wb-muted" style={{ paddingBlock: 'calc(var(--u) * 10)' }}>
              {shift.isPending ? '' : t('attendance:clock.nonWorkingDay')}
            </div>
          )}
        </section>

        {/* 右頁：戳記塊與簽名欄 */}
        <section className="wb-spread-sign">
          {stamp}

          <SignatureField
            signed={s?.nextAction === null}
            rows={[
              {
                label: t('common:field.status'),
                value: s?.status ? t('attendance:status.' + s.status) : '',
              },
              {
                label: t('attendance:clock.workMinutes'),
                value: s?.workMinutes != null ? fmtMinutes(t, s.workMinutes) : '',
              },
              {
                label: t('attendance:clock.clockIn'),
                value: s?.clockInAt ? fmtTime(s.clockInAt) : '',
              },
              {
                label: t('attendance:clock.clockOut'),
                value: s?.clockOutAt ? fmtTime(s.clockOutAt) : '',
              },
            ]}
          />

          <div className="wb-margin">
            {/* 待簽是待辦不是異常，因此不用警示色 —— 那個顏色只留給逾期、駁回、缺卡 */}
            <MarginEntry
              label={t('approval:title')}
              value={pending.data ?? 0}
              onClick={() => navigate('/approvals')}
            />
            {(balances.data ?? []).map((b) => (
              <MarginEntry
                key={b.leaveTypeId}
                label={leaveTypeLabel(t, b.leaveTypeCode)}
                value={b.availableDays}
                note={
                  b.nextExpiryAt
                    ? t('leave:balance.nextExpiry', {
                        minutes: fmtMinutes(t, b.nextExpiryMinutes ?? 0),
                        date: b.nextExpiryAt,
                      })
                    : undefined
                }
              />
            ))}
          </div>
        </section>
      </div>
    </>
  );
}
