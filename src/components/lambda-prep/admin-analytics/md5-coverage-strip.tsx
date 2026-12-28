import { CheckCircle2, AlertTriangle } from 'lucide-react';
import type { CatalogMd5Coverage } from '@/lib/resource-lookup-server';

interface Md5CoverageStripProps {
  coverage: CatalogMd5Coverage | null;
  className?: string;
}

/**
 * Compact status strip displaying MD5 checksum population across all
 * indexed resource datasets so admins can verify 1-year immutable caching readiness.
 */
export function Md5CoverageStrip({ coverage, className = '' }: Md5CoverageStripProps) {
  if (!coverage) return null;

  const isComplete = coverage.missingMd5 === 0 && coverage.total > 0;
  const missingDatasets = coverage.datasets.filter((d) => d.missingMd5 > 0);
  const pct = Math.max(0, Math.min(100, coverage.percent));

  return (
    <div
      data-testid="admin-md5-coverage"
      className={`rounded-2xl border px-4 py-3 ${
        isComplete
          ? 'border-emerald-500/25 bg-emerald-500/[0.05]'
          : 'border-amber-500/30 bg-amber-500/[0.06]'
      } ${className}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-medium text-foreground">
          {isComplete ? (
            <CheckCircle2 size={15} className="shrink-0 text-emerald-600 dark:text-emerald-400" />
          ) : (
            <AlertTriangle size={15} className="shrink-0 text-amber-600 dark:text-amber-400" />
          )}
          <span>MD5 checksums</span>
          <span className="font-mono text-xs font-semibold tabular-nums text-foreground">
            {coverage.withMd5.toLocaleString()} / {coverage.total.toLocaleString()}
          </span>
          <span className="text-xs font-medium text-muted-foreground">
            ({pct.toFixed(1)}%)
          </span>
        </div>
        <span
          className={`text-xs font-medium ${
            isComplete
              ? 'text-emerald-700 dark:text-emerald-300'
              : 'text-amber-700 dark:text-amber-300'
          }`}
        >
          {isComplete
            ? `All eligible files ready for 1-year immutable edge cache${
                coverage.skippedGoogleApps ? ` (${coverage.skippedGoogleApps} Google Docs excluded)` : ''
              }`
            : `${coverage.missingMd5.toLocaleString()} missing — re-crawl to enable immutable cache${
                coverage.skippedGoogleApps ? ` (${coverage.skippedGoogleApps} Google Docs excluded)` : ''
              }`}
        </span>
      </div>

      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-border/60">
        <div
          className={`h-full rounded-full transition-all duration-500 ${
            isComplete ? 'bg-emerald-500' : 'bg-amber-500'
          }`}
          style={{ width: `${pct}%` }}
        />
      </div>

      {missingDatasets.length > 0 && (
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {missingDatasets.map((row) => (
            <span
              key={`${row.source}:${row.classSlug}`}
              className="rounded-md border border-amber-500/30 bg-background/80 px-2 py-0.5 font-mono text-[11px] tabular-nums text-amber-800 dark:text-amber-200"
            >
              {row.source === 'cisce' ? 'CISCE' : 'Community'} · {row.classLabel}:{' '}
              {row.missingMd5.toLocaleString()} missing
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
