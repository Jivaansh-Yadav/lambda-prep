import {
  Check,
  Copy,
  Download,
  Minus,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { type ReactNode, useState } from 'react';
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
    border: 'border-indigo-500/20 dark:border-indigo-400/20',
    hoverBorder: 'hover:border-indigo-500/45 dark:hover:border-indigo-400/45',
    surface:
      'bg-gradient-to-br from-indigo-500/[0.06] via-card to-card dark:from-indigo-400/[0.08] dark:via-card dark:to-card',
    iconBg: 'bg-indigo-500/14 text-indigo-600 dark:bg-indigo-400/18 dark:text-indigo-300',
    iconText: 'text-indigo-600 dark:text-indigo-400',
    accentText: 'text-indigo-600 dark:text-indigo-300',
    barBg: 'bg-gradient-to-r from-indigo-500 to-violet-500 dark:from-indigo-400 dark:to-violet-400',
    ring: 'focus-visible:ring-indigo-500/40',
    badge:
      'border-indigo-500/25 bg-indigo-500/10 text-indigo-700 dark:border-indigo-400/30 dark:bg-indigo-400/15 dark:text-indigo-300',
  },
  violet: {
    border: 'border-violet-500/20 dark:border-violet-400/20',
    hoverBorder: 'hover:border-violet-500/45 dark:hover:border-violet-400/45',
    surface:
      'bg-gradient-to-br from-violet-500/[0.06] via-card to-card dark:from-violet-400/[0.08] dark:via-card dark:to-card',
    iconBg: 'bg-violet-500/14 text-violet-600 dark:bg-violet-400/18 dark:text-violet-300',
    iconText: 'text-violet-600 dark:text-violet-400',
    accentText: 'text-violet-600 dark:text-violet-300',
    barBg: 'bg-gradient-to-r from-violet-500 to-fuchsia-500 dark:from-violet-400 dark:to-fuchsia-400',
    ring: 'focus-visible:ring-violet-500/40',
    badge:
      'border-violet-500/25 bg-violet-500/10 text-violet-700 dark:border-violet-400/30 dark:bg-violet-400/15 dark:text-violet-300',
  },
  emerald: {
    border: 'border-emerald-500/20 dark:border-emerald-400/20',
    hoverBorder: 'hover:border-emerald-500/45 dark:hover:border-emerald-400/45',
    surface:
      'bg-gradient-to-br from-emerald-500/[0.06] via-card to-card dark:from-emerald-400/[0.08] dark:via-card dark:to-card',
    iconBg: 'bg-emerald-500/14 text-emerald-600 dark:bg-emerald-400/18 dark:text-emerald-300',
    iconText: 'text-emerald-600 dark:text-emerald-400',
    accentText: 'text-emerald-600 dark:text-emerald-300',
    barBg: 'bg-gradient-to-r from-emerald-500 to-teal-500 dark:from-emerald-400 dark:to-teal-400',
    ring: 'focus-visible:ring-emerald-500/40',
    badge:
      'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/30 dark:bg-emerald-400/15 dark:text-emerald-300',
  },
  teal: {
    border: 'border-teal-500/20 dark:border-teal-400/20',
    hoverBorder: 'hover:border-teal-500/45 dark:hover:border-teal-400/45',
    surface:
      'bg-gradient-to-br from-teal-500/[0.06] via-card to-card dark:from-teal-400/[0.08] dark:via-card dark:to-card',
    iconBg: 'bg-teal-500/14 text-teal-600 dark:bg-teal-400/18 dark:text-teal-300',
    iconText: 'text-teal-600 dark:text-teal-400',
    accentText: 'text-teal-600 dark:text-teal-300',
    barBg: 'bg-gradient-to-r from-teal-500 to-cyan-500 dark:from-teal-400 dark:to-cyan-400',
    ring: 'focus-visible:ring-teal-500/40',
    badge:
      'border-teal-500/25 bg-teal-500/10 text-teal-700 dark:border-teal-400/30 dark:bg-teal-400/15 dark:text-teal-300',
  },
  amber: {
    border: 'border-amber-500/25 dark:border-amber-400/22',
    hoverBorder: 'hover:border-amber-500/50 dark:hover:border-amber-400/50',
    surface:
      'bg-gradient-to-br from-amber-500/[0.07] via-card to-card dark:from-amber-400/[0.08] dark:via-card dark:to-card',
    iconBg: 'bg-amber-500/14 text-amber-600 dark:bg-amber-400/18 dark:text-amber-300',
    iconText: 'text-amber-600 dark:text-amber-400',
    accentText: 'text-amber-600 dark:text-amber-300',
    barBg: 'bg-gradient-to-r from-amber-500 to-orange-500 dark:from-amber-400 dark:to-orange-400',
    ring: 'focus-visible:ring-amber-500/40',
    badge:
      'border-amber-500/30 bg-amber-500/12 text-amber-800 dark:border-amber-400/30 dark:bg-amber-400/15 dark:text-amber-300',
  },
  rose: {
    border: 'border-rose-500/20 dark:border-rose-400/20',
    hoverBorder: 'hover:border-rose-500/45 dark:hover:border-rose-400/45',
    surface:
      'bg-gradient-to-br from-rose-500/[0.06] via-card to-card dark:from-rose-400/[0.08] dark:via-card dark:to-card',
    iconBg: 'bg-rose-500/14 text-rose-600 dark:bg-rose-400/18 dark:text-rose-300',
    iconText: 'text-rose-600 dark:text-rose-400',
    accentText: 'text-rose-600 dark:text-rose-300',
    barBg: 'bg-gradient-to-r from-rose-500 to-pink-500 dark:from-rose-400 dark:to-pink-400',
    ring: 'focus-visible:ring-rose-500/40',
    badge:
      'border-rose-500/25 bg-rose-500/10 text-rose-700 dark:border-rose-400/30 dark:bg-rose-400/15 dark:text-rose-300',
  },
  sky: {
    border: 'border-sky-500/20 dark:border-sky-400/20',
    hoverBorder: 'hover:border-sky-500/45 dark:hover:border-sky-400/45',
    surface:
      'bg-gradient-to-br from-sky-500/[0.06] via-card to-card dark:from-sky-400/[0.08] dark:via-card dark:to-card',
    iconBg: 'bg-sky-500/14 text-sky-600 dark:bg-sky-400/18 dark:text-sky-300',
    iconText: 'text-sky-600 dark:text-sky-400',
    accentText: 'text-sky-600 dark:text-sky-300',
    barBg: 'bg-gradient-to-r from-sky-500 to-indigo-500 dark:from-sky-400 dark:to-indigo-400',
    ring: 'focus-visible:ring-sky-500/40',
    badge:
      'border-sky-500/25 bg-sky-500/10 text-sky-700 dark:border-sky-400/30 dark:bg-sky-400/15 dark:text-sky-300',
  },
  neutral: {
    border: 'border-border/80',
    hoverBorder: 'hover:border-primary/35',
    surface: 'bg-card',
    iconBg: 'bg-muted text-muted-foreground',
    iconText: 'text-muted-foreground',
    accentText: 'text-foreground',
    barBg: 'bg-primary',
    ring: 'focus-visible:ring-primary/40',
    badge: 'border-border bg-muted/70 text-muted-foreground',
  },
};

/** Curvy, single-elevation panel surface shared across every Admin Panel view. */
export function AdminPanel({
  tone = 'neutral',
  className,
  children,
}: {
  tone?: AdminTone;
  className?: string;
  children: ReactNode;
}) {
  const styles = ADMIN_TONE_STYLES[tone];
  return (
    <section
      className={cn(
        'rounded-3xl border bg-card p-6 shadow-sm transition-colors duration-200',
        styles.border,
        className,
      )}
    >
      {children}
    </section>
  );
}

/** Curvy frosted Recharts tooltip with crisp tabular figures. */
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
    <div className="min-w-[180px] rounded-2xl border border-indigo-500/20 bg-background/95 px-4 py-3 text-sm shadow-xl backdrop-blur-md">
      {formattedLabel && (
        <p className="mb-2 border-b border-border/60 pb-1.5 text-xs font-semibold text-foreground">
          {formattedLabel}
        </p>
      )}
      <ul className="space-y-1.5">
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
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: entry.color ?? '#6366f1' }}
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
          'inline-flex shrink-0 items-center whitespace-nowrap rounded-full border border-emerald-500/30 bg-emerald-500/12 font-mono font-semibold tabular-nums text-emerald-700 dark:border-emerald-400/35 dark:bg-emerald-400/15 dark:text-emerald-300',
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
          'inline-flex shrink-0 items-center whitespace-nowrap rounded-full border border-rose-500/30 bg-rose-500/12 font-mono font-semibold tabular-nums text-rose-700 dark:border-rose-400/35 dark:bg-rose-400/15 dark:text-rose-300',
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
        'inline-flex shrink-0 items-center whitespace-nowrap rounded-full border border-border/80 bg-muted/70 font-mono font-medium tabular-nums text-muted-foreground',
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

/** One-click copy button with instant check confirmation. */
export function CopyButton({
  value,
  label = 'Copy',
  copiedLabel = 'Copied',
  className,
  iconOnly = false,
}: {
  value: string;
  label?: string;
  copiedLabel?: string;
  className?: string;
  iconOnly?: boolean;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard API can fail in restricted frames; fail quietly.
    }
  };

  return (
    <button
      type="button"
      onClick={(e) => void handleCopy(e)}
      title={copied ? copiedLabel : label}
      aria-label={copied ? copiedLabel : label}
      className={cn(
        'inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl border border-border/70 bg-background/80 text-xs font-medium text-muted-foreground transition-colors hover:border-indigo-500/40 hover:bg-indigo-500/8 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40',
        iconOnly ? 'h-8 w-8' : 'h-9 px-3',
        copied && 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
        className,
      )}
    >
      {copied ? <Check size={14} /> : <Copy size={14} />}
      {!iconOnly && <span>{copied ? copiedLabel : label}</span>}
    </button>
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
) {
  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((row) => row.map(escapeCsvCell).join(',')),
  ];
  const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename.endsWith('.csv') ? filename : `${filename}.csv`;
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
        'inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-indigo-500/25 bg-indigo-500/[0.06] px-3 text-xs font-semibold text-indigo-700 transition-colors hover:border-indigo-500/45 hover:bg-indigo-500/12 disabled:opacity-45 dark:border-indigo-400/25 dark:bg-indigo-400/10 dark:text-indigo-300 dark:hover:border-indigo-400/45',
        className,
      )}
    >
      <Download size={14} />
      {label}
    </button>
  );
}
