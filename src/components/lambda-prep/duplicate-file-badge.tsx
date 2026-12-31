import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Copy, ExternalLink, FileText } from "lucide-react";
import { getFileDuplicates } from "@/lib/duplicates-server";
import type { FileDuplicateReport } from "@/lib/resource-lookup-server";

interface DuplicateFileBadgeProps {
  fileId: string;
}

const clientCache = new Map<string, FileDuplicateReport>();
const inFlight = new Map<string, Promise<FileDuplicateReport>>();

function fetchDuplicatesCached(fileId: string): Promise<FileDuplicateReport> {
  const hit = clientCache.get(fileId);
  if (hit) return Promise.resolve(hit);
  const existing = inFlight.get(fileId);
  if (existing) return existing;
  const req = getFileDuplicates({ data: { fileId } })
    .then((report) => {
      clientCache.set(fileId, report);
      return report;
    })
    .finally(() => {
      inFlight.delete(fileId);
    });
  inFlight.set(fileId, req);
  return req;
}

/**
 * Compact violet pill rendered beside the delivery-source badge whenever a
 * resource shares its exact MD5 checksum with one or more other indexed files.
 * Clicking opens an inline popup listing every matching duplicate copy with
 * direct `?file=` links so each copy can be inspected individually.
 */
export function DuplicateFileBadge({ fileId }: DuplicateFileBadgeProps) {
  const [report, setReport] = useState<FileDuplicateReport | null>(() => clientCache.get(fileId) ?? null);
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    setOpen(false);
    const cached = clientCache.get(fileId);
    if (cached) {
      setReport(cached);
      return;
    }
    setReport(null);
    void fetchDuplicatesCached(fileId)
      .then((res) => {
        if (!cancelled) setReport(res);
      })
      .catch(() => {
        if (!cancelled) setReport(null);
      });
    return () => {
      cancelled = true;
    };
  }, [fileId]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  if (!report || report.duplicates.length === 0) return null;

  const extraCount = report.duplicates.length;
  const badgeLabel = extraCount === 1 ? "Duplicate" : `Duplicate · ${extraCount}`;
  const shortMd5 = report.md5Checksum ? report.md5Checksum.slice(0, 8) : null;

  return (
    <div ref={wrapRef} className="relative inline-flex shrink-0 items-center">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={`This file has ${extraCount} exact MD5 duplicate${extraCount === 1 ? "" : "s"}. Click to view.`}
        data-testid="pdf-duplicate-badge"
        data-duplicate-count={extraCount}
        className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-violet-500/35 bg-violet-500/12 px-2.5 py-1 text-xs font-semibold leading-none text-violet-700 transition-colors hover:bg-violet-500/18 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:border-violet-400/35 dark:bg-violet-400/15 dark:text-violet-300"
      >
        <Copy size={12.5} aria-hidden="true" />
        <span>{badgeLabel}</span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Duplicate files sharing the same MD5 checksum"
          data-testid="pdf-duplicate-popover"
          className="absolute left-0 top-full z-40 mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-xl border border-border bg-card p-3.5 text-left shadow-xl sm:w-96"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-foreground">
                Duplicate files ({extraCount})
              </p>
              <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
                Identical content hash matched across the catalog. Each copy keeps its own analytics.
              </p>
            </div>
            {shortMd5 && (
              <span
                title={report.md5Checksum ?? undefined}
                className="shrink-0 rounded-md border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] font-medium text-muted-foreground"
              >
                {shortMd5}
              </span>
            )}
          </div>

          <ul className="mt-2.5 max-h-64 space-y-1.5 overflow-y-auto pr-0.5">
            {report.duplicates.map((dup) => {
              const sourceLabel = dup.source === "cisce" ? "CISCE" : dup.source === "community" ? "Community" : null;
              const metaParts = [dup.classLabel, dup.subject, sourceLabel].filter(Boolean);
              return (
                <li
                  key={dup.fileId}
                  className="group flex items-start gap-2 rounded-lg border border-border/70 bg-muted/40 p-2 transition-colors hover:border-violet-500/35 hover:bg-violet-500/[0.06]"
                >
                  <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-violet-500/12 text-violet-700 dark:bg-violet-400/15 dark:text-violet-300">
                    <FileText size={13} aria-hidden="true" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <a
                      href={dup.href}
                      onClick={() => setOpen(false)}
                      className="flex items-start gap-1 text-xs font-semibold leading-snug text-foreground hover:text-violet-700 dark:hover:text-violet-300"
                    >
                      <span className="min-w-0 flex-1 break-words">{dup.name}</span>
                      <ArrowUpRight size={12} className="mt-0.5 shrink-0 opacity-65" aria-hidden="true" />
                    </a>
                    <p className="mt-0.5 truncate text-[10.5px] text-muted-foreground">
                      {metaParts.join(" · ")}
                    </p>
                  </div>
                  <a
                    href={dup.driveUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    title="Open on Google Drive"
                    aria-label={`Open ${dup.name} on Google Drive`}
                    className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
                  >
                    <ExternalLink size={12} aria-hidden="true" />
                  </a>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
