import { useQuery } from '@tanstack/react-query';
import { Alert, Calendar, Spin, Typography } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { calendarApi } from '../../api/calendar';
import { Heading } from '../../components/ledger';
import { describeError } from '../../lib/errors';

const { Text } = Typography;

/**
 * 我的班表：以月曆檢視自己每一天適用的班別。
 *
 * 資料來自工作日查詢端點，伺服端已把調班解析進每一天，前端只負責呈現；
 * 不在這裡另外推導班別，否則與打卡、請假的判定可能對不上。
 */
export function MyShiftsPage() {
  const { t } = useTranslation(['shift', 'common']);
  const [month, setMonth] = useState<Dayjs>(dayjs());

  // 月曆面板固定顯示六週（42 天），會露出前後月的日期，連同它們一起查
  const gridStart = month.startOf('month').startOf('week');
  const from = gridStart.format('YYYY-MM-DD');
  const to = gridStart.add(41, 'day').format('YYYY-MM-DD');
  const q = useQuery({
    queryKey: ['working-days', 'mine', from, to],
    queryFn: () => calendarApi.workingDays(from, to),
  });
  const byDate = useMemo(() => new Map((q.data ?? []).map((d) => [d.date, d])), [q.data]);

  return (
    <div className="wb-shifts">
      <div>
        <Heading level={1}>{t('shift:myShifts.title')}</Heading>
        <Text type="secondary">{t('shift:myShifts.subtitle')}</Text>
      </div>

      {q.error && <Alert type="error" showIcon message={describeError(t, q.error)} />}

      <Spin spinning={q.isPending}>
        <Calendar
          className="wb-shift-calendar"
          value={month}
          onPanelChange={(d) => setMonth(d)}
          onSelect={(d, info) => {
            if (info.source !== 'date') setMonth(d);
          }}
          fullCellRender={(d, info) => {
            if (info.type !== 'date') return info.originNode;
            const day = byDate.get(d.format('YYYY-MM-DD'));
            const outside = d.month() !== month.month();
            return (
              <div
                className="wb-shift-day"
                data-outside={outside ? 'true' : undefined}
                data-today={d.isSame(dayjs(), 'day') ? 'true' : undefined}
                data-off={day && !day.isWorkingDay ? 'true' : undefined}
                data-adjusted={day?.isWorkingDay && day.isAdjusted ? 'true' : undefined}
              >
                <span className="wb-shift-date">{d.date()}</span>
                {day &&
                  (day.isWorkingDay ? (
                    <>
                      <span className="wb-shift-code">{day.scheduleCode ?? day.scheduleName}</span>
                      <span className="wb-shift-time">
                        {day.shiftStartTime}–{day.shiftEndTime}
                      </span>
                      {day.isAdjusted && (
                        <span className="wb-shift-mark">{t('shift:myShifts.adjusted')}</span>
                      )}
                    </>
                  ) : (
                    <span className="wb-shift-off">
                      {day.holidayName ?? t('shift:myShifts.dayOff')}
                    </span>
                  ))}
              </div>
            );
          }}
        />
      </Spin>
    </div>
  );
}
