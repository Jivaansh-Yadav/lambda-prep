import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Minus,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { buildExportFilename } from '@/lib/admin-export';
import { cn } from '@/lib/utils';

export type AdminTone =
  | 'indigo'
  | 'violet'
  | 'emerald'
  | 'teal'
  | 'amber'
  | 'rose'
  | 'sky'
  | 'neutral';

export const ADMIN_TONE_STYLES: Record<
  AdminTone,
  {
    border: string;
    hoverBorder: string;
    surface: string;
    iconBg: string;
    iconText: string;
    accentText: string;
    barBg: string;
    ring: string;
    badge: string;
  }
> = {
  indigo: {
    border: 'border-border',
    hoverBorder: 'hover:border-primary/45',
    surface: 'bg-card',
    iconBg: 'bg-[var(--blue-soft)] text-primary',
    iconText: 'text-primary',
    accentText: 'text-primary',
    barBg: 'bg-primary',
    ring: 'focus-visible:ring-primary/35',
    badge: 'border-primary/25 bg-[var(--blue-soft)] text-primary',
  },
  violet: {
    border: 'border-border',
    hoverBorder: 'hover:border-[var(--purple-ink)]/45',
    surface: 'bg-card',
    iconBg: 'bg-[var(--purple-soft)] text-[var(--purple-ink)]',
    iconText: 'text-[var(--purple-ink)]',
    accentText: 'text-[var(--purple-ink)]',
    barBg: 'bg-[var(--purple-ink)]',
    ring: 'focus-visible:ring-primary/35',
    badge: 'border-[var(--purple-ink)]/25 bg-[var(--purple-soft)] text-[var(--purple-ink)]',
  },
  emerald: {
    border: 'border-border',
    hoverBorder: 'hover:border-[var(--green-ink)]/45',
    surface: 'bg-card',
    iconBg: 'bg-[var(--green-soft)] text-[var(--green-ink)]',
    iconText: 'text-[var(--green-ink)]',
    accentText: 'text-[var(--green-ink)]',
    barBg: 'bg-[var(--green-ink)]',
    ring: 'focus-visible:ring-primary/35',
    badge: 'border-[var(--green-ink)]/25 bg-[var(--green-soft)] text-[var(--green-ink)]',
  },
  teal: {
    border: 'border-border',
    hoverBorder: 'hover:border-[var(--teal-ink)]/45',
    surface: 'bg-card',
    iconBg: 'bg-[var(--teal-soft)] text-[var(--teal-ink)]',
    iconText: 'text-[var(--teal-ink)]',
    accentText: 'text-[var(--teal-ink)]',
    barBg: 'bg-[var(--teal-ink)]',
    ring: 'focus-visible:ring-primary/35',
    badge: 'border-[var(--teal-ink)]/25 bg-[var(--teal-soft)] text-[var(--teal-ink)]',
  },
  amber: {
    border: 'border-border',
    hoverBorder: 'hover:border-[var(--amber-ink)]/45',
    surface: 'bg-card',
    iconBg: 'bg-[var(--amber-soft)] text-[var(--amber-ink)]',
    iconText: 'text-[var(--amber-ink)]',
    accentText: 'text-[var(--amber-ink)]',
    barBg: 'bg-[var(--amber-ink)]',
    ring: 'focus-visible:ring-primary/35',
    badge: 'border-[var(--amber-ink)]/25 bg-[var(--amber-soft)] text-[var(--amber-ink)]',
  },
  rose: {
    border: 'border-border',
    hoverBorder: 'hover:border-[var(--rose-ink)]/45',
    surface: 'bg-card',
    iconBg: 'bg-[var(--rose-soft)] text-[var(--rose-ink)]',
    iconText: 'text-[var(--rose-ink)]',
    accentText: 'text-[var(--rose-ink)]',
    barBg: 'bg-[var(--rose-ink)]',
    ring: 'focus-visible:ring-primary/35',
    badge: 'border-[var(--rose-ink)]/25 bg-[var(--rose-soft)] text-[var(--rose-ink)]',
  },
  sky: {
    border: 'border-border',
    hoverBorder: 'hover:border-primary/45',
    surface: 'bg-card',
    iconBg: 'bg-[var(--blue-soft)] text-primary',
    iconText: 'text-primary',
    accentText: 'text-primary',
    barBg: 'bg-primary',
    ring: 'focus-visible:ring-primary/35',
    badge: 'border-primary/25 bg-[var(--blue-soft)] text-primary',
  },
  neutral: {
    border: 'border-border',
    hoverBorder: 'hover:border-primary/35',
    surface: 'bg-card',
    iconBg: 'bg-secondary text-muted-foreground',
    iconText: 'text-muted-foreground',
    accentText: 'text-foreground',
    barBg: 'bg-primary',
    ring: 'focus-visible:ring-primary/35',
    badge: 'border-border bg-secondary text-muted-foreground',
  },
};

/** Clean panel surface matching Lambda Prep's native card styling. */
export function AdminPanel({
  tone: _tone = 'neutral',
  className,
  children,
}: {
  tone?: AdminTone;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section
      className={cn(
        'rounded-2xl border border-border bg-card p-5 sm:p-6',
        className,
      )}
    >
      {children}
    </section>
  );
}

/** Crisp solid Recharts tooltip (avoids backdrop-blur compositing lag). */
export function AdminChartTooltip({
  active,
  payload,
  label,
  labelFormatter,
  valueFormatter,
}: {
  active?: boolean;
  payload?: ReadonlyArray<{
    name?: string;
    value?: number | string;
    color?: string;
    dataKey?: string;
  }>;
  label?: string | number;
  labelFormatter?: (label: string) => string;
  valueFormatter?: (value: number, name: string, dataKey?: string) => string;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const formattedLabel =
    label !== undefined
      ? labelFormatter
        ? labelFormatter(String(label))
        : String(label)
      : '';

  return (
    <div className="min-w-[176px] rounded-xl border border-border bg-popover px-3.5 py-2.5 text-sm shadow-md">
      {formattedLabel && (
        <p className="mb-1.5 border-b border-border pb-1.5 text-xs font-semibold text-foreground">
          {formattedLabel}
        </p>
      )}
      <ul className="space-y-1">
        {payload.map((entry, idx) => {
          const raw = typeof entry.value === 'number' ? entry.value : Number(entry.value ?? 0);
          const name = String(entry.name ?? entry.dataKey ?? 'Value');
          const display = valueFormatter
            ? valueFormatter(raw, name, entry.dataKey ? String(entry.dataKey) : undefined)
            : Number.isFinite(raw)
              ? raw.toLocaleString()
              : String(entry.value ?? '—');
          return (
            <li key={`${entry.dataKey ?? idx}`} className="flex items-center justify-between gap-4">
              <span className="flex items-center gap-2 text-xs text-muted-foreground">
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: entry.color ?? 'var(--primary)' }}
                  aria-hidden="true"
                />
                {name}
              </span>
              <span className="font-mono text-xs font-semibold tabular-nums text-foreground">
                {display}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Semantic resource up/down delta badge for GitHub Actions workflow runs and tabs. */
export function ResourceDeltaBadge({
  delta,
  size = 'sm',
  showUnit = false,
  className,
}: {
  delta: number | null | undefined;
  size?: 'xs' | 'sm';
  showUnit?: boolean;
  className?: string;
}) {
  if (delta === null || delta === undefined) return null;

  const sizeClass =
    size === 'xs'
      ? 'gap-1 px-2 py-0.5 text-[11px]'
      : 'gap-1.5 px-2.5 py-1 text-xs';
  const iconSize = size === 'xs' ? 11 : 13;
  const formatted = Math.abs(delta).toLocaleString();
  const unit = showUnit ? ` ${Math.abs(delta) === 1 ? 'file' : 'files'}` : '';

  if (delta > 0) {
    return (
      <span
        className={cn(
          'inline-flex shrink-0 items-center whitespace-nowrap rounded-full border border-[var(--green-ink)]/25 bg-[var(--green-soft)] font-mono font-semibold tabular-nums text-[var(--green-ink)]',
          sizeClass,
          className,
        )}
        title={`Resources increased by ${formatted} compared to the previous completed run`}
      >
        <TrendingUp size={iconSize} aria-hidden="true" />
        +{formatted}
        {unit}
      </span>
    );
  }

  if (delta < 0) {
    return (
      <span
        className={cn(
          'inline-flex shrink-0 items-center whitespace-nowrap rounded-full border border-[var(--rose-ink)]/25 bg-[var(--rose-soft)] font-mono font-semibold tabular-nums text-[var(--rose-ink)]',
          sizeClass,
          className,
        )}
        title={`Resources decreased by ${formatted} compared to the previous completed run`}
      >
        <TrendingDown size={iconSize} aria-hidden="true" />
        −{formatted}
        {unit}
      </span>
    );
  }

  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center whitespace-nowrap rounded-full border border-border bg-secondary font-mono font-medium tabular-nums text-muted-foreground',
        sizeClass,
        className,
      )}
      title="No change in total resource count compared to the previous completed run"
    >
      <Minus size={iconSize} aria-hidden="true" />
      0{unit}
    </span>
  );
}

/** Escapes a CSV cell safely (prevents formula injection on Excel opens). */
function escapeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

/** Triggers a clean client-side CSV download for any admin table. */
export function downloadCsv(
  filename: string,
  headers: readonly string[],
  rows: ReadonlyArray<ReadonlyArray<unknown>>,
  options?: { rangeLabel?: string | undefined },
) {
  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((row) => row.map(escapeCsvCell).join(',')),
  ];
  const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  const stem = filename.replace(/\.csv$/i, '');
  link.download = buildExportFilename(stem, { rangeLabel: options?.rangeLabel, ext: 'csv' });
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function ExportCsvButton({
  onClick,
  disabled,
  label = 'Export CSV',
  className,
}: {
  onClick: () => void;
  disabled?: boolean;
  label?: string;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        'inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-border bg-secondary px-3 text-xs font-semibold text-foreground transition-colors hover:border-primary/40 hover:bg-[var(--blue-soft)] hover:text-primary disabled:opacity-45',
        className,
      )}
    >
      <Download size={14} />
      {label}
    </button>
  );
}

/** Compact period-over-period delta badge (+12% / −4% / +2.1pt). */
export function PeriodDeltaBadge({
  value,
  unit = '%',
  invertColors = false,
  comparisonLabel,
  className,
}: {
  value: number | null | undefined;
  unit?: '%' | 'pt';
  invertColors?: boolean;
  comparisonLabel?: string | null | undefined;
  className?: string;
}) {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  const rounded = Math.round(value * 10) / 10;
  const isZero = Math.abs(rounded) < 0.05;
  const isPositive = rounded > 0;
  const isGood = invertColors ? !isPositive : isPositive;

  const toneClass = isZero
    ? 'border-border bg-secondary text-muted-foreground'
    : isGood
      ? 'border-[var(--green-ink)]/25 bg-[var(--green-soft)] text-[var(--green-ink)]'
      : 'border-[var(--rose-ink)]/25 bg-[var(--rose-soft)] text-[var(--rose-ink)]';

  const label = isZero
    ? `0${unit}`
    : `${isPositive ? '+' : '−'}${Math.abs(rounded).toFixed(Math.abs(rounded) >= 10 || unit === '%' ? 0 : 1)}${unit}`;

  const tooltip = comparisonLabel
    ? `Change ${comparisonLabel}`
    : 'Compared to the previous matching window';

  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums',
        toneClass,
        className,
      )}
      title={tooltip}
      aria-label={`${label} ${tooltip}`}
    >
      {isZero ? (
        <Minus size={11} aria-hidden="true" />
      ) : isPositive ? (
        <TrendingUp size={11} aria-hidden="true" />
      ) : (
        <TrendingDown size={11} aria-hidden="true" />
      )}
      {label}
    </span>
  );
}

export type AnomalyAlert = {
  id: string;
  severity: 'warn' | 'critical' | 'info';
  title: string;
  detail: string;
  actionLabel?: string;
  onAction?: () => void;
};

/** Clean highlight strip flagging bounce spikes, traffic drops, broken links, schema drift, or D1 headroom. */
export function AnomalyAlertsStrip({ alerts }: { alerts: AnomalyAlert[] }) {
  if (alerts.length === 0) {
    return (
      <div className="flex items-center gap-2.5 rounded-xl border border-[var(--green-ink)]/20 bg-[var(--green-soft)]/60 px-4 py-2.5 text-xs text-[var(--green-ink)]">
        <CheckCircle2 size={15} className="shrink-0" aria-hidden="true" />
        <span className="font-medium">All health checks look normal for this timeframe.</span>
      </div>
    );
  }

  return (
    <div className="space-y-2" role="region" aria-label="Anomalies and alerts">
      {alerts.map((alert) => {
        const cls =
          alert.severity === 'critical'
            ? 'border-[var(--rose-ink)]/35 bg-[var(--rose-soft)]/70 text-[var(--rose-ink)]'
            : alert.severity === 'warn'
              ? 'border-[var(--amber-ink)]/35 bg-[var(--amber-soft)]/70 text-[var(--amber-ink)]'
              : 'border-primary/25 bg-[var(--blue-soft)]/70 text-primary';

        return (
          <div
            key={alert.id}
            className={cn(
              'flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm',
              cls,
            )}
          >
            <div className="flex min-w-0 items-start gap-2.5">
              <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
              <div className="min-w-0">
                <p className="font-semibold leading-snug">{alert.title}</p>
                <p className="mt-0.5 text-xs opacity-90">{alert.detail}</p>
              </div>
            </div>
            {alert.actionLabel && alert.onAction && (
              <button
                type="button"
                onClick={alert.onAction}
                className="shrink-0 rounded-lg border border-current/25 bg-background/70 px-3 py-1.5 text-xs font-semibold transition-colors hover:bg-background"
              >
                {alert.actionLabel}
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

/**
 * Compact monospace MD5 checksum cell with one-click copy and check feedback.
 * Shows an em-dash when a file (e.g. a Google Doc or unhashed row) has no MD5.
 */
export function Md5CopyCell({
  md5,
  className,
}: {
  md5: string | null | undefined;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const clean = typeof md5 === 'string' ? md5.trim().toLowerCase() : '';
  if (!clean) {
    return (
      <span
        className={cn('font-mono text-xs text-muted-foreground/60', className)}
        title="No MD5 checksum available"
      >
        —
      </span>
    );
  }

  const short = clean.length > 10 ? `${clean.slice(0, 8)}…` : clean;

  const handleCopy = async () => {
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(clean);
        ok = true;
      }
    } catch {
      // fall through
    }
    if (!ok) {
      try {
        const textarea = document.createElement('textarea');
        textarea.value = clean;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        ok = document.execCommand('copy');
        document.body.removeChild(textarea);
      } catch {
        ok = false;
      }
    }
    if (!ok) return;
    setCopied(true);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      setCopied(false);
      timerRef.current = null;
    }, 1800);
  };

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        void handleCopy();
      }}
      className={cn(
        'inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-md border border-border/70 bg-muted/60 px-2 font-mono text-[11px] tabular-nums text-muted-foreground transition-colors hover:border-primary/40 hover:bg-[var(--blue-soft)] hover:text-primary',
        copied && 'border-[var(--green-ink)]/35 bg-[var(--green-soft)] text-[var(--green-ink)]',
        className,
      )}
      title={copied ? 'Copied MD5 checksum' : `Copy MD5: ${clean}`}
      aria-label={copied ? 'MD5 checksum copied' : `Copy MD5 checksum ${clean}`}
      data-testid="md5-copy-btn"
    >
      <span>{copied ? 'Copied' : short}</span>
      {copied ? <Check size={11} aria-hidden="true" /> : <Copy size={11} aria-hidden="true" />}
    </button>
  );
}


