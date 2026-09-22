import { DatePicker } from 'antd';
import dayjs from 'dayjs';

/** 年月選擇器，值為 { year, month }。 */
export function MonthPicker({
  value,
  onChange,
}: {
  value: { year: number; month: number };
  onChange: (v: { year: number; month: number }) => void;
}) {
  return (
    <DatePicker
      picker="month"
      allowClear={false}
      value={dayjs(new Date(value.year, value.month - 1, 1))}
      onChange={(d) => d && onChange({ year: d.year(), month: d.month() + 1 })}
    />
  );
}
