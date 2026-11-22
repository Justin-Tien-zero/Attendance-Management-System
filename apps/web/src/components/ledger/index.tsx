import { timeToMinutes } from '@ams/shared';
import type { CSSProperties, ReactNode } from 'react';

/**
 * 值更簿的基本語彙。
 *
 * 核心動線不使用 Ant Design 的容器元件：這個世界靠劃線分隔，沒有卡片、
 * 沒有陰影、沒有圓角。所有圖示為自繪 SVG，統一筆畫粗細，不用文字符號充當。
 */

/** 帳冊劃線。這個世界唯一的分隔手段。 */
export function Rule({ strong = false }: { strong?: boolean }) {
  return (
    <hr className="wb-rule" style={strong ? { borderTopColor: 'var(--rule-strong)' } : undefined} />
  );
}

/** 一段的標題。上方留白多於下方，由 CSS 統一控制。 */
export function Heading({ children, level = 2 }: { children: ReactNode; level?: 1 | 2 }) {
  const Tag = level === 1 ? 'h1' : 'h2';
  return (
    <Tag className="wb-title" style={level === 2 ? { fontSize: 'var(--t-head)' } : undefined}>
      {children}
    </Tag>
  );
}

/**
 * 帳冊的邊欄條目：一列一條劃線，左為名目、右為數值。
 * 待簽件數與假別餘額都用這個，而不是各自一張卡片。
 */
export function MarginEntry({
  label,
  value,
  note,
  href,
  onClick,
  tone = 'plain',
}: {
  label: ReactNode;
  value: ReactNode;
  note?: ReactNode;
  href?: string;
  onClick?: () => void;
  tone?: 'plain' | 'alert' | 'signed';
}) {
  const valueColor =
    tone === 'alert' ? 'var(--alert)' : tone === 'signed' ? 'var(--brass)' : 'inherit';
  const interactive = Boolean(href || onClick);

  const body = (
    <>
      <span style={{ display: 'grid', gap: 2, minWidth: 0 }}>
        <span style={{ fontSize: 'var(--t-record)' }}>{label}</span>
        {note && (
          <span className="wb-muted" style={{ fontSize: '0.6875rem' }}>
            {note}
          </span>
        )}
      </span>
      <span
        style={{
          fontSize: 'var(--t-head)',
          fontWeight: 600,
          color: valueColor,
          whiteSpace: 'nowrap',
        }}
      >
        {value}
      </span>
    </>
  );

  const style: CSSProperties = {
    display: 'flex',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 'calc(var(--u) * 4)',
    padding: 'calc(var(--u) * 2.5) 0',
    borderBottom: '1px solid var(--rule)',
    color: 'inherit',
    textDecoration: 'none',
    background: 'none',
    border: 0,
    borderBottomWidth: 1,
    borderBottomStyle: 'solid',
    borderBottomColor: 'var(--rule)',
    font: 'inherit',
    width: '100%',
    textAlign: 'left',
    cursor: interactive ? 'pointer' : 'default',
  };

  if (href) {
    return (
      <a href={href} style={style}>
        {body}
      </a>
    );
  }
  if (onClick) {
    return (
      <button type="button" onClick={onClick} style={style}>
        {body}
      </button>
    );
  }
  return <div style={style}>{body}</div>;
}

/** 戳記塊：打卡鍵。方形、厚、無圓角，站著也按得中。 */
export function Stamp({
  label,
  caption,
  serial,
  onClick,
  disabled,
  signed,
  busy,
}: {
  label: string;
  caption?: string;
  /** 印章上緣的編號行，實務上是日期或單號 */
  serial: string;
  onClick?: () => void;
  disabled?: boolean;
  signed?: boolean;
  busy?: boolean;
}) {
  return (
    <button
      type="button"
      className="wb-stamp"
      onClick={onClick}
      disabled={disabled || busy}
      data-signed={signed ? 'true' : undefined}
      aria-busy={busy || undefined}
    >
      {/* 印章的內框：實際的戳記都有一圈與邊緣留距的框 */}
      <span className="wb-stamp-ring" aria-hidden="true" />
      <span className="wb-stamp-serial">{serial}</span>
      <span className="wb-stamp-word">{label}</span>
      {caption && <span className="wb-stamp-clock">{caption}</span>}
    </button>
  );
}

export interface ScaleMark {
  /** 距離班次起點的分鐘數 */
  atMinute: number;
  label: string;
  time: string;
  /** 剛落下的墨點會暈開一次 */
  fresh?: boolean;
}

/**
 * 刻度每小時至少佔的高度。
 *
 * 刻度的高度原本完全取決於容器：桌機上由跨頁撐開，手機上卻只剩內容本身的高度，
 * 整點標時與打卡註記會擠成一團互相壓字。以這個值設下限後，下面兩個「最小間距」
 * 才換算得出確定的分鐘數 —— 刻度只會比下限高，不會更矮，因此間距只會更寬鬆。
 */
const HOUR_PX = 36;
/** 標時字（11px）不互相壓到所需的最小間距，換算成分鐘 */
const HOUR_LABEL_GAP_MINUTES = (16 / HOUR_PX) * 60;
/** 打卡註記（一行 record 字級）不互相壓到所需的最小間距，換算成分鐘 */
const MARK_GAP_MINUTES = (22 / HOUR_PX) * 60;

/**
 * 位置太近的打卡合併成一筆標示。
 *
 * 兩筆打卡若落在同一段像素上，標籤會互相蓋掉，畫面上就只剩其中一筆 ——
 * 而這張簿子的承諾是每一筆都追得到。合併後兩個名目並列，數量不會憑空消失。
 * 比較的是畫在刻度上的位置：區間外的打卡都釘在邊界，必須以釘住後的位置判斷。
 */
function groupMarks(
  marks: readonly ScaleMark[],
  spanMinutes: number,
): { atMinute: number; time: string; labels: string[] }[] {
  const clamp = (m: number) => Math.min(spanMinutes, Math.max(0, m));
  const groups: { atMinute: number; time: string; labels: string[] }[] = [];

  for (const m of [...marks].sort((a, b) => a.atMinute - b.atMinute)) {
    const last = groups.at(-1);
    if (last && clamp(m.atMinute) - clamp(last.atMinute) < MARK_GAP_MINUTES) {
      last.labels.push(m.label);
      if (last.time !== m.time) last.time = last.time + ' / ' + m.time;
      continue;
    }
    groups.push({ atMinute: m.atMinute, time: m.time, labels: [m.label] });
  }
  return groups;
}

/**
 * 落在班次區間外的打卡（早到、晚退、跨日班的例外）只能釘在刻度邊界上，
 * 位置無法如實表達。這種墨點改用警示色標出，避免位置看起來像準時。
 */
function isOffScale(atMinute: number, spanMinutes: number): boolean {
  return atMinute < 0 || atMinute > spanMinutes;
}

/**
 * 這一更的時間刻度。
 *
 * 自班次起點畫到終點，休息時段是刻度上一段凹口，打卡時刻以墨點釘在對應位置，
 * 此刻以一條細游標線標出。
 *
 * 每一條整點刻線橫貫整個左頁：值更簿翻開就是這個樣子 —— 先有格線，
 * 再逐格填字，沒填的那幾行仍然是簿子的一部分。這是結構，不是裝飾。
 * 刻線分三級：換更（班次起訖）最重、整點次之、休息時段以斷口表示。
 *
 * 內容欄只放打卡註記。註記以絕對定位釘在時刻上，任何流式內容放進同一欄
 * 都會被它壓字，班次事實因此由呼叫端寫在刻度之外。
 */
export function WatchScale({
  spanMinutes,
  breakFrom,
  breakTo,
  nowMinute,
  marks,
  startLabel,
  endLabel,
}: {
  spanMinutes: number;
  breakFrom?: number | null;
  breakTo?: number | null;
  nowMinute?: number | null;
  marks: ScaleMark[];
  startLabel: string;
  endLabel: string;
}) {
  const pct = (m: number) => Math.min(100, Math.max(0, (m / spanMinutes) * 100));

  const startHourMinute = timeToMinutes(startLabel);
  const ticks: { at: number; label: string; bookend?: boolean }[] = [
    { at: 0, label: startLabel, bookend: true },
  ];
  for (let m = 60 - (startHourMinute % 60 || 60); m < spanMinutes; m += 60) {
    if (m === 0) continue;
    const clock = (startHourMinute + m) % 1440;
    ticks.push({
      at: m,
      label:
        String(Math.floor(clock / 60)).padStart(2, '0') + ':' + String(clock % 60).padStart(2, '0'),
    });
  }
  ticks.push({ at: spanMinutes, label: endLabel, bookend: true });

  // 貼著換更線的整點只畫線、不標時：08:00 與 08:10、16:00 與 16:10 這類組合
  // 兩行字會疊在一起，而換更的時刻才是那一帶該讀到的字
  const labelled = ticks.filter(
    (tick) =>
      tick.bookend ||
      (tick.at >= HOUR_LABEL_GAP_MINUTES && spanMinutes - tick.at >= HOUR_LABEL_GAP_MINUTES),
  );

  const hasBreak = breakFrom != null && breakTo != null && breakTo > breakFrom;

  return (
    <div
      className="wb-scale"
      style={{ '--scale-min-h': `${Math.round((spanMinutes / 60) * HOUR_PX)}px` } as CSSProperties}
    >
      {/* 格線：橫貫左頁，換更的兩條最重 */}
      <div className="wb-scale-rules" aria-hidden="true">
        {ticks.map((tick) => (
          <span
            key={'rule-' + tick.label}
            className="wb-scale-rule"
            data-bookend={tick.bookend ? 'true' : undefined}
            style={{ top: `${pct(tick.at)}%` }}
          />
        ))}
        {hasBreak && (
          // 休息時段：格線在這一段斷開，簿子上是留給交接的空檔
          <span
            className="wb-scale-break"
            style={{
              top: `${pct(breakFrom!)}%`,
              height: `${pct(breakTo!) - pct(breakFrom!)}%`,
            }}
          />
        )}
      </div>

      {/* 整點標時 */}
      <div className="wb-scale-hours">
        {labelled.map((tick) => (
          <span
            key={tick.label}
            className={tick.bookend ? 'wb-scale-hour' : 'wb-scale-hour wb-muted'}
            data-bookend={tick.bookend ? 'true' : undefined}
            style={{ top: `${pct(tick.at)}%` }}
          >
            {tick.label}
          </span>
        ))}
      </div>

      {/* 時間軸本身 */}
      <div className="wb-scale-axis">
        {hasBreak && (
          <span
            className="wb-scale-axis-break"
            style={{
              top: `${pct(breakFrom!)}%`,
              height: `${pct(breakTo!) - pct(breakFrom!)}%`,
            }}
          />
        )}
        {nowMinute != null && nowMinute >= 0 && nowMinute <= spanMinutes && (
          <span className="wb-scale-now" style={{ top: `${pct(nowMinute)}%` }} />
        )}
        {marks.map((m) => (
          <span
            key={'dot-' + m.label + m.time}
            className={'wb-scale-dot' + (m.fresh ? ' wb-bleed' : '')}
            data-off={isOffScale(m.atMinute, spanMinutes) ? 'true' : undefined}
            style={{ top: `${pct(m.atMinute)}%` }}
          />
        ))}
      </div>

      {/* 寫在格線上的打卡註記 */}
      <div className="wb-scale-body">
        {groupMarks(marks, spanMinutes).map((group) => (
          <span
            key={'mark-' + group.atMinute + group.labels.join()}
            className="wb-scale-mark"
            data-off={isOffScale(group.atMinute, spanMinutes) ? 'true' : undefined}
            style={{ top: `${pct(group.atMinute)}%` }}
          >
            <span className="wb-scale-mark-time">{group.time}</span>
            {/* 兩筆打卡落在同一位置時並列標示，不讓其中一筆消失 */}
            <span className="wb-muted">{group.labels.join('・')}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

/** 自繪圖示，統一 1.5px 筆畫。不用文字符號或 emoji 充當圖示。 */
export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="square"
      strokeLinejoin="miter"
      aria-hidden="true"
      focusable="false"
    >
      {ICON_PATHS[name]}
    </svg>
  );
}

export type IconName =
  | 'watch'
  | 'ledger'
  | 'leave'
  | 'overtime'
  | 'sign'
  | 'deputy'
  | 'report'
  | 'gauge'
  | 'admin'
  | 'punch'
  | 'add'
  | 'arrow'
  | 'ask';

const ICON_PATHS: Record<IconName, ReactNode> = {
  watch: (
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="M12 8v4l3 2" />
    </>
  ),
  ledger: (
    <>
      <path d="M5 4h14v16H5z" />
      <path d="M9 4v16M12 9h5M12 13h5" />
    </>
  ),
  leave: (
    <>
      <path d="M4 6h16v14H4z" />
      <path d="M4 10h16M9 3v4M15 3v4" />
    </>
  ),
  overtime: (
    <>
      <circle cx="12" cy="13" r="7" />
      <path d="M12 10v3l2 1M9 3h6" />
    </>
  ),
  sign: (
    <>
      <path d="M4 17c4 0 5-9 8-9s2 6 5 6" />
      <path d="M4 21h16" />
    </>
  ),
  deputy: (
    <>
      <circle cx="9" cy="9" r="3" />
      <path d="M4 20c0-3 2-5 5-5s5 2 5 5M16 8h4M18 6v4" />
    </>
  ),
  report: (
    <>
      <path d="M5 4h14v16H5z" />
      <path d="M9 15v-3M12 15v-6M15 15v-4" />
    </>
  ),
  gauge: (
    <>
      <path d="M4 18a8 8 0 1 1 16 0" />
      <path d="M12 18l4-5" />
    </>
  ),
  admin: (
    <>
      <path d="M5 5h14v14H5z" />
      <path d="M9 9h6v6H9z" />
    </>
  ),
  ask: (
    <>
      <path d="M5 4h14v16H5z" />
      <path d="M9 4v16" />
      <path d="M12.5 10.5a1.8 1.8 0 1 1 2.4 1.7v1.3M14.9 16v.6" />
    </>
  ),
  add: (
    <>
      <path d="M12 5v14M5 12h14" />
    </>
  ),
  punch: (
    <>
      <path d="M6 5h12v14H6z" />
      <path d="M9 10h6M9 14h6" />
    </>
  ),
  // 鑽入記號。用文字的 → 會落回平台字型的字符，與自繪的筆畫對不上，
  // 也違反這個世界「不用文字符號當圖示」的規定
  arrow: (
    <>
      <path d="M4 12h15" />
      <path d="M13 6l6 6-6 6" />
    </>
  ),
};

/**
 * 讓 Ant Design 的表格在窄螢幕上改為逐列呈現。
 *
 * 手機上把十欄塞進 390px 會讓每格折成三行，操作欄還會被裁到畫面外 ——
 * 主管在手機上就按不到核准。這裡把欄名寫進每個儲存格的 data-label，
 * CSS 便能在窄螢幕把表格轉成「欄名 + 值」的帳冊條目。
 */
export function withRowLabels<T extends { title?: unknown; onCell?: unknown }>(
  columns: readonly T[],
): T[] {
  return columns.map((col) => {
    const title = typeof col.title === 'string' ? col.title : '';
    return { ...col, onCell: () => ({ 'data-label': title }) } as T;
  });
}

export interface SignatureRow {
  label: string;
  value: string;
}

/**
 * 簽名欄。
 *
 * 值更簿的右頁是一張簽收表：每一項寫在一條劃線上，線先畫好、值後填上，
 * 沒填的那條線仍然在。這比「小標題加一個破折號」更接近這份文件本來的樣子。
 * 這一更結案時，整欄以黃銅標記 —— 那是全頁唯一一次黃銅。
 */
export function SignatureField({
  rows,
  caption,
  signed,
}: {
  rows: readonly SignatureRow[];
  /** 欄位下緣的說明，例如這一更的歸屬日期 */
  caption?: string;
  signed?: boolean;
}) {
  return (
    <div className="wb-sign" data-signed={signed ? 'true' : undefined}>
      {rows.map((r) => (
        <div className="wb-sign-row" key={r.label}>
          <span className="wb-sign-label">{r.label}</span>
          <span className="wb-sign-value">{r.value}</span>
        </div>
      ))}
      {caption && <span className="wb-sign-caption">{caption}</span>}
    </div>
  );
}
