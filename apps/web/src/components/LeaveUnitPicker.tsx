import { ALL_LEAVE_UNITS, type LeaveUnit } from '@ams/shared';
import { Radio } from 'antd';
import { useTranslation } from 'react-i18next';

/**
 * 請假單位選擇器。
 *
 * 只列出該假別允許的單位；未指定 allowedUnits 時列出全部，
 * 讓尚未選定假別的情況也能先顯示選項。
 */
export function LeaveUnitPicker({
  value,
  onChange,
  allowedUnits,
  disabled,
}: {
  value?: LeaveUnit;
  onChange?: (value: LeaveUnit) => void;
  allowedUnits?: readonly LeaveUnit[];
  disabled?: boolean;
}) {
  const { t } = useTranslation(['leave']);
  const units = allowedUnits ?? ALL_LEAVE_UNITS;

  return (
    <Radio.Group
      value={value}
      onChange={(e) => onChange?.(e.target.value as LeaveUnit)}
      disabled={disabled}
      optionType="button"
      buttonStyle="solid"
      options={units.map((u) => ({ value: u, label: t('leave:unit.' + u) }))}
    />
  );
}

/**
 * 依假別的最小時數單位產生時間選擇器的限制。
 *
 * antd 的 minuteStep 上限為 59，無法表達「每 60 分鐘一格」，
 * 因此一小時以上的單位改以 disabledTime 只開放整點，效果相同。
 */
type MinuteStep = 1 | 2 | 3 | 4 | 5 | 6 | 10 | 12 | 15 | 20 | 30;
const VALID_STEPS: MinuteStep[] = [1, 2, 3, 4, 5, 6, 10, 12, 15, 20, 30];

export function timePickerLimitsFor(minimumUnitMinutes: number | undefined): {
  minuteStep: MinuteStep;
  disabledTime?: () => { disabledMinutes: () => number[] };
} {
  const unit = minimumUnitMinutes && minimumUnitMinutes > 0 ? minimumUnitMinutes : 30;
  if (unit >= 60) {
    const nonZero = Array.from({ length: 59 }, (_, i) => i + 1);
    return { minuteStep: 1, disabledTime: () => ({ disabledMinutes: () => nonZero }) };
  }
  return { minuteStep: VALID_STEPS.includes(unit as MinuteStep) ? (unit as MinuteStep) : 30 };
}
