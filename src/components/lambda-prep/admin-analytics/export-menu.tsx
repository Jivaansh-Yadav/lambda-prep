import { Download, FileSpreadsheet, FileText, Loader2, FileCode2 } from 'lucide-react';
import { useState } from 'react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import {
  runAnalyticsExport,
  type ExportFormat,
  type ExportMeta,
  type ExportSectionPayload,
} from '@/lib/admin-export';

export function AnalyticsExportMenu({
  title,
  rangeLabel,
  getSections,
  exportMeta,
  label = 'Export',
  iconOnly = false,
  includeIndex,
  className,
}: {
  title: string;
  rangeLabel: string;
  getSections: () => ExportSectionPayload[];
  exportMeta?: ExportMeta | (() => ExportMeta);
  label?: string;
  iconOnly?: boolean;
  includeIndex?: boolean;
  className?: string;
}) {
  const [busy, setBusy] = useState(false);

  const handleExport = async (format: ExportFormat) => {
    setBusy(true);
    try {
      const sections = getSections();
      const meta = typeof exportMeta === 'function' ? exportMeta() : exportMeta;
      await runAnalyticsExport(format, title, rangeLabel, sections, {
        ...(includeIndex !== undefined ? { includeIndex } : {}),
        ...(meta ? { meta } : {}),
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          disabled={busy}
          title={label}
          aria-label={label}
          className={cn(
            'inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl border border-border bg-secondary text-xs font-semibold text-foreground transition-colors hover:border-primary/40 hover:bg-[var(--blue-soft)] hover:text-primary disabled:opacity-50',
            iconOnly ? 'h-9 w-9' : 'h-9 px-3',
            className,
          )}
        >
          {busy ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />}
          {!iconOnly && <span>{busy ? 'Exporting…' : label}</span>}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52 rounded-xl">
        <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">
          Export {title}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void handleExport('pdf')} className="cursor-pointer gap-2.5">
          <FileText size={15} className="text-[var(--rose-ink)]" />
          <div>
            <p className="text-sm font-medium">PDF report (.pdf)</p>
            <p className="text-[11px] text-muted-foreground">Charts, rounded tables &amp; links</p>
          </div>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void handleExport('md')} className="cursor-pointer gap-2.5">
          <FileCode2 size={15} className="text-primary" />
          <div>
            <p className="text-sm font-medium">Markdown (.md)</p>
            <p className="text-[11px] text-muted-foreground">Indexed notes &amp; tables</p>
          </div>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void handleExport('csv')} className="cursor-pointer gap-2.5">
          <FileSpreadsheet size={15} className="text-[var(--green-ink)]" />
          <div>
            <p className="text-sm font-medium">Spreadsheet (.csv)</p>
            <p className="text-[11px] text-muted-foreground">Excel / Sheets ready</p>
          </div>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
