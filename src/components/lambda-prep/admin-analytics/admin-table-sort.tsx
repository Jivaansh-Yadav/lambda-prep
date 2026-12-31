import { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CheckCircle2,
  ChevronDown,
  File,
  FileImage,
  FileSpreadsheet,
  FileText,
} from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { TableHead } from '@/components/ui/table';
import { ANALYTICS_MAX_AGE_DAYS } from '@/lib/admin-server';
import {
  PRIMARY_ANALYTICS_RANGES,
  SUBDAY_ANALYTICS_RANGES,
} from '@/lib/admin-ranges';
import type { SortState } from '@/lib/table-sort';
import { formatDayLabel } from '@/lib/time-labels';
import type { FileKind } from '@/lib/resources-data';

export function toIsoDate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

export function isoDaysAgo(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return toIsoDate(date);
}

export function RangeSelect<T extends string>({
  value,
  onChange,
  ranges,
  labels,
  from = '',
  to = '',
  onCustomChange,
}: {
  value: T;
  onChange: (next: T) => void;
  ranges: readonly T[];
  labels: Record<string, string>;
  from?: string;
  to?: string;
  onCustomChange?: (from: string, to: string) => void;
}) {
  const today = isoDaysAgo(0);
  const usesMoreSubmenu = ranges.includes('30m' as T) || ranges.includes('custom' as T);
  const primarySet = new Set<string>(PRIMARY_ANALYTICS_RANGES);
  const subdaySet = new Set<string>(SUBDAY_ANALYTICS_RANGES);
  const primaryOptions = usesMoreSubmenu ? ranges.filter((r) => primarySet.has(r)) : ranges;
  const moreOptions = usesMoreSubmenu
    ? ranges.filter((r) => subdaySet.has(r) || (r as string) === 'custom')
    : [];
  const isMoreActive = moreOptions.includes(value);

  return (
    <div className="flex flex-wrap items-center gap-2.5">
      {usesMoreSubmenu ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="inline-flex h-10 min-w-[174px] items-center justify-between gap-2 rounded-2xl border border-border/80 bg-background/80 px-3.5 text-sm font-medium text-foreground transition-colors hover:border-primary/40"
            >
              <span className="truncate">{labels[value] ?? value}</span>
              <ChevronDown size={15} className="shrink-0 opacity-60" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52 rounded-2xl p-1.5">
            {primaryOptions.map((r) => {
              const active = r === value;
              return (
                <DropdownMenuItem
                  key={r}
                  onSelect={() => onChange(r)}
                  className={`cursor-pointer justify-between rounded-xl px-3 py-2 text-sm ${
                    active ? 'bg-primary/10 font-semibold text-primary' : ''
                  }`}
                >
                  <span>{labels[r] ?? r}</span>
                  {active && <CheckCircle2 size={14} />}
                </DropdownMenuItem>
              );
            })}
            {moreOptions.length > 0 && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger
                    className={`cursor-pointer rounded-xl px-3 py-2 text-sm ${
                      isMoreActive ? 'bg-primary/10 font-semibold text-primary' : ''
                    }`}
                  >
                    More ranges
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent className="w-48 rounded-2xl p-1.5">
                    {moreOptions.map((r) => {
                      const active = r === value;
                      return (
                        <DropdownMenuItem
                          key={r}
                          onSelect={() => onChange(r)}
                          className={`cursor-pointer justify-between rounded-xl px-3 py-2 text-sm ${
                            active ? 'bg-primary/10 font-semibold text-primary' : ''
                          }`}
                        >
                          <span>{labels[r] ?? r}</span>
                          {active && <CheckCircle2 size={14} />}
                        </DropdownMenuItem>
                      );
                    })}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <Select value={value} onValueChange={(next) => onChange(next as T)}>
          <SelectTrigger className="h-10 w-[174px] rounded-2xl border-border/80 bg-background/80 text-sm font-medium">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="rounded-2xl">
            {ranges.map((r) => (
              <SelectItem key={r} value={r} className="rounded-xl text-sm">
                {labels[r] ?? r}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      {onCustomChange && (value as string) === 'custom' && (
        <div className="flex basis-full flex-wrap items-center gap-2 sm:basis-auto sm:shrink-0">
          <Input
            type="date"
            value={from}
            min={isoDaysAgo(ANALYTICS_MAX_AGE_DAYS)}
            max={to || today}
            onChange={(e) => onCustomChange(e.target.value, to)}
            aria-label="Start date"
            className="h-10 w-[158px] shrink-0 text-sm"
          />
          <span className="text-sm text-muted-foreground">to</span>
          <Input
            type="date"
            value={to}
            min={from}
            max={today}
            onChange={(e) => onCustomChange(from, e.target.value)}
            aria-label="End date"
            className="h-10 w-[158px] shrink-0 text-sm"
          />
        </div>
      )}
    </div>
  );
}

export function formatBytes(size: string | null): string {
  if (!size) return '—';
  const n = Number(size);
  if (!Number.isFinite(n)) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export const FILE_KIND_ICON: Record<FileKind, typeof FileText> = {
  pdf: FileText,
  docx: File,
  xlsx: FileSpreadsheet,
  pptx: File,
  image: FileImage,
  other: FileText,
};

export function formatRelativeTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  const diffMs = Date.now() - date.getTime();
  const diffMin = Math.round(diffMs / 60000);
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.round(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d ago`;
  return formatDayLabel(value);
}

export function useSortState<K extends string>(
  initialKey: K,
  options?: { textKeys?: readonly K[]; initialDir?: SortState<K>['dir'] }
): [SortState<K>, (key: K) => void] {
  const textKeys = options?.textKeys ?? [];
  const firstDir = (key: K): SortState<K>['dir'] =>
    textKeys.includes(key) ? 'asc' : 'desc';
  const [sort, setSort] = useState<SortState<K>>({
    key: initialKey,
    dir: options?.initialDir ?? firstDir(initialKey),
  });
  const toggle = (key: K) =>
    setSort((current) =>
      current.key === key
        ? { key, dir: current.dir === 'desc' ? 'asc' : 'desc' }
        : { key, dir: firstDir(key) }
    );
  return [sort, toggle];
}

export function SortHeaderLabel<K extends string>({
  label,
  column,
  sort,
  onSort,
  nowrap = false,
}: {
  label: string;
  column: K;
  sort: SortState<K>;
  onSort: (column: K) => void;
  nowrap?: boolean;
}) {
  const active = sort.key === column;
  const Icon = active ? (sort.dir === 'desc' ? ArrowDown : ArrowUp) : ArrowUpDown;
  return (
    <button
      type="button"
      onClick={() => onSort(column)}
      title={
        active
          ? `Sorted by ${label.toLowerCase()} — ${sort.dir === 'desc' ? 'descending' : 'ascending'}, click to reverse`
          : `Sort by ${label.toLowerCase()}`
      }
      className={`inline-flex items-center gap-1 rounded-sm text-left transition-colors hover:text-foreground ${
        nowrap ? 'whitespace-nowrap ' : ''
      }${active ? 'text-foreground' : ''}`}
    >
      {label}
      <Icon size={12} className={active ? 'shrink-0' : 'shrink-0 opacity-40'} />
    </button>
  );
}

function ariaSortFor<K extends string>(column: K, sort: SortState<K>): 'ascending' | 'descending' | 'none' {
  if (sort.key !== column) return 'none';
  return sort.dir === 'desc' ? 'descending' : 'ascending';
}

export function SortableHead<K extends string>({
  label,
  column,
  sort,
  onSort,
  className,
}: {
  label: string;
  column: K;
  sort: SortState<K>;
  onSort: (column: K) => void;
  className?: string;
}) {
  return (
    <TableHead className={className} aria-sort={ariaSortFor(column, sort)}>
      <SortHeaderLabel label={label} column={column} sort={sort} onSort={onSort} />
    </TableHead>
  );
}

export function SortableTh<K extends string>({
  label,
  column,
  sort,
  onSort,
  className,
}: {
  label: string;
  column: K;
  sort: SortState<K>;
  onSort: (column: K) => void;
  className?: string;
}) {
  return (
    <th className={className} aria-sort={ariaSortFor(column, sort)}>
      <SortHeaderLabel label={label} column={column} sort={sort} onSort={onSort} nowrap />
    </th>
  );
}
