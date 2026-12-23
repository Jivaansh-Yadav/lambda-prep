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
        'inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg border border-border bg-background text-xs font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:bg-[var(--blue-soft)] hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/35',
        iconOnly ? 'h-8 w-8' : 'h-9 px-3',
        copied && 'border-[var(--green-ink)]/30 bg-[var(--green-soft)] text-[var(--green-ink)]',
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
        'inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-border bg-secondary px-3 text-xs font-semibold text-foreground transition-colors hover:border-primary/40 hover:bg-[var(--blue-soft)] hover:text-primary disabled:opacity-45',
        className,
      )}
    >
      <Download size={14} />
      {label}
    </button>
  );
}
