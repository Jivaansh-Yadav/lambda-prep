import type { AnalyticsDashboardMode } from './deep-analytics-view';

function SkeletonBar({ className }: { className: string }) {
  return (
    <div
      aria-hidden="true"
      className={`animate-pulse rounded-md bg-muted motion-reduce:animate-none ${className}`}
    />
  );
}

function SkeletonCard({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`rounded-2xl border border-border bg-card p-5 ${className ?? ''}`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 shrink-0 animate-pulse rounded-xl bg-muted motion-reduce:animate-none" />
          <SkeletonBar className="h-4 w-24" />
        </div>
        <div className="h-4 w-4 animate-pulse rounded-full bg-muted/80 motion-reduce:animate-none" />
      </div>
      <div className="mt-4 flex items-baseline gap-2.5">
        <SkeletonBar className="h-8 w-20" />
        <SkeletonBar className="h-5 w-14 rounded-md" />
      </div>
      <SkeletonBar className="mt-2.5 h-3 w-36 max-w-full" />
    </div>
  );
}

function SkeletonChartPanel({
  heightClass = 'h-64',
  titleWidth = 'w-44',
}: {
  heightClass?: string;
  titleWidth?: string;
}) {
  return (
    <div
      aria-hidden="true"
      className="rounded-2xl border border-border bg-card p-5 sm:p-6"
    >
      <div className="mb-4 flex items-center justify-between gap-3">
        <div className="space-y-2">
          <SkeletonBar className={`h-5 ${titleWidth}`} />
          <SkeletonBar className="h-3 w-56 max-w-[65vw]" />
        </div>
        <SkeletonBar className="h-8 w-20 rounded-lg" />
      </div>
      <div
        className={`relative w-full overflow-hidden rounded-xl border border-border/60 bg-muted/35 ${heightClass}`}
      >
        <div className="flex h-full items-end gap-2 px-4 pb-4 pt-8">
          {[38, 62, 48, 76, 54, 84, 68, 44, 72, 58, 90, 64].map((pct, i) => (
            <div
              key={i}
              className="flex-1 animate-pulse rounded-t-md bg-muted motion-reduce:animate-none"
              style={{ height: `${pct}%`, animationDelay: `${i * 45}ms` }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * Ghost loading skeleton matching the exact grid geometry of `AdminOverview`
 * so opening the admin panel or changing the date/time range never flashes
 * stale, partial, or zeroed metrics.
 */
export function AdminOverviewSkeleton({ rangeLabel }: { rangeLabel: string }) {
  return (
    <div
      className="space-y-6"
      role="status"
      aria-busy="true"
      aria-label={`Loading overview analytics for ${rangeLabel}`}
    >
      <span className="sr-only">Loading overview analytics for {rangeLabel}…</span>

      {/* Operational 5-card pulse row */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
        {Array.from({ length: 5 }).map((_, i) => (
          <SkeletonCard key={i} />
        ))}
      </div>

      {/* Hero Performance snapshot */}
      <div
        aria-hidden="true"
        className="rounded-2xl border border-border bg-card p-6 sm:p-7"
      >
        <div className="grid grid-cols-1 items-center gap-6 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-6">
            <div className="flex items-center gap-2">
              <SkeletonBar className="h-3.5 w-36" />
              <SkeletonBar className="h-3.5 w-20" />
            </div>
            <div className="flex flex-wrap items-baseline gap-3">
              <SkeletonBar className="h-12 w-36" />
              <SkeletonBar className="h-5 w-24" />
            </div>
            <div className="space-y-2">
              <SkeletonBar className="h-4 w-full max-w-lg" />
              <SkeletonBar className="h-4 w-3/4 max-w-md" />
            </div>
            <div className="flex flex-wrap gap-2.5 pt-1">
              <SkeletonBar className="h-10 w-36 rounded-xl" />
              <SkeletonBar className="h-10 w-32 rounded-xl" />
            </div>
          </div>
          <div className="lg:col-span-6">
            <div className="flex h-48 items-end gap-2 rounded-xl border border-border/60 bg-muted/35 px-4 pb-4 pt-6 sm:h-56">
              {[32, 46, 40, 62, 52, 74, 60, 82, 68, 78, 56, 86].map((pct, i) => (
                <div
                  key={i}
                  className="flex-1 animate-pulse rounded-t-md bg-muted motion-reduce:animate-none"
                  style={{ height: `${pct}%`, animationDelay: `${i * 40}ms` }}
                />
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Primary KPI strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <SkeletonCard key={i} />
        ))}
      </div>

      {/* Two-column analytics panels */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        <div className="xl:col-span-8">
          <SkeletonChartPanel heightClass="h-64" titleWidth="w-48" />
        </div>
        <div className="xl:col-span-4">
          <SkeletonChartPanel heightClass="h-64" titleWidth="w-32" />
        </div>
      </div>

      {/* Secondary resource & audience panels */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <SkeletonChartPanel heightClass="h-52" titleWidth="w-40" />
        <div aria-hidden="true" className="rounded-2xl border border-border bg-card p-5 sm:p-6">
          <SkeletonBar className="mb-4 h-5 w-36" />
          <div className="space-y-3">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="flex items-center justify-between gap-4">
                <SkeletonBar className="h-4 flex-1 max-w-[68%]" />
                <SkeletonBar className="h-4 w-16" />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Ghost loading skeleton matching `DeepAnalyticsView` in both Summary and
 * Full Detailed modes so changing the range never shows half-merged data.
 */
export function DeepAnalyticsSkeleton({
  rangeLabel,
  mode,
}: {
  rangeLabel: string;
  mode: AnalyticsDashboardMode;
}) {
  return (
    <div
      className="space-y-6"
      role="status"
      aria-busy="true"
      aria-label={`Loading ${mode === 'summary' ? 'summary' : 'detailed'} analytics for ${rangeLabel}`}
    >
      <span className="sr-only">
        Loading {mode === 'summary' ? 'summary' : 'detailed'} analytics for {rangeLabel}…
      </span>

      {/* Export bar placeholder */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SkeletonBar className="h-4 w-56" />
        <SkeletonBar className="h-9 w-36 rounded-xl" />
      </div>

      {/* 5 executive KPI tiles */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {Array.from({ length: 5 }).map((_, i) => (
          <SkeletonCard key={i} />
        ))}
      </div>

      {/* Main trend chart */}
      <SkeletonChartPanel heightClass="h-72" titleWidth="w-52" />

      {/* Split charts */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <SkeletonChartPanel heightClass="h-64" titleWidth="w-40" />
        <SkeletonChartPanel heightClass="h-64" titleWidth="w-44" />
      </div>

      {/* Table skeleton */}
      <div aria-hidden="true" className="rounded-2xl border border-border bg-card p-5 sm:p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <SkeletonBar className="h-5 w-44" />
          <SkeletonBar className="h-9 w-56 max-w-full rounded-xl" />
        </div>
        <div className="space-y-2.5">
          {Array.from({ length: mode === 'detailed' ? 7 : 5 }).map((_, i) => (
            <div
              key={i}
              className="flex items-center justify-between gap-4 rounded-xl border border-border/50 bg-muted/20 px-4 py-3"
            >
              <SkeletonBar className="h-4 flex-1 max-w-[55%]" />
              <SkeletonBar className="hidden h-4 w-20 sm:block" />
              <SkeletonBar className="h-4 w-16" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * Ghost loading skeleton matching `ResourceStatsCard`'s 5 activity cards and
 * side-by-side Top Resources bar charts.
 */
export function ResourceStatsSkeleton({ rangeLabel }: { rangeLabel: string }) {
  return (
    <div
      className="space-y-6"
      role="status"
      aria-busy="true"
      aria-label={`Loading resource stats for ${rangeLabel}`}
    >
      <span className="sr-only">Loading resource stats for {rangeLabel}…</span>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {Array.from({ length: 5 }).map((_, i) => (
          <SkeletonCard key={i} />
        ))}
      </div>
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <SkeletonChartPanel heightClass="h-64" titleWidth="w-48" />
        <SkeletonChartPanel heightClass="h-64" titleWidth="w-44" />
      </div>
    </div>
  );
}
