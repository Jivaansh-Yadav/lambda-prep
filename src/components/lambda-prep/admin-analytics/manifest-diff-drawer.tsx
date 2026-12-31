import { useMemo, useState } from 'react';
import { FileDiff, Upload } from 'lucide-react';
import { diffManifestEntries, type ManifestEntryLike } from '@/lib/study-companion';

interface LoadedManifest {
  label: string;
  entries: ManifestEntryLike[];
}

function parseManifestJson(raw: string, fallbackName: string): LoadedManifest | null {
  try {
    const parsed = JSON.parse(raw) as {
      generatedAt?: string;
      files?: Array<{ relativePath?: string; path?: string; name?: string; md5?: string | null; md5Checksum?: string | null; size?: number | null }>;
    };
    if (!Array.isArray(parsed.files)) return null;
    const entries: ManifestEntryLike[] = parsed.files
      .map((f) => ({
        path: String(f.relativePath ?? f.path ?? f.name ?? '').trim(),
        md5: (f.md5 ?? f.md5Checksum ?? null) ? String(f.md5 ?? f.md5Checksum).toLowerCase() : null,
        size: typeof f.size === 'number' ? f.size : null,
      }))
      .filter((e) => e.path.length > 0);
    return {
      label: parsed.generatedAt ? `${fallbackName} (${parsed.generatedAt.slice(0, 10)})` : fallbackName,
      entries,
    };
  } catch {
    return null;
  }
}

export function ManifestDiffBacktracer({
  currentManifest,
}: {
  currentManifest?: ManifestEntryLike[];
}) {
  const [left, setLeft] = useState<LoadedManifest | null>(null);
  const [right, setRight] = useState<LoadedManifest | null>(null);
  const [error, setError] = useState<string | null>(null);

  const effectiveRight: LoadedManifest | null = useMemo(() => {
    if (right) return right;
    if (currentManifest && currentManifest.length > 0) {
      return { label: 'Current live selection', entries: currentManifest };
    }
    return null;
  }, [right, currentManifest]);

  const diff = useMemo(() => {
    if (!left || !effectiveRight) return null;
    return diffManifestEntries(left.entries, effectiveRight.entries);
  }, [left, effectiveRight]);

  async function handleFile(side: 'left' | 'right', file: File | null) {
    if (!file) return;
    setError(null);
    const parsed = parseManifestJson(await file.text(), file.name);
    if (!parsed) {
      setError(`Could not parse ${file.name} as a Lambda Prep MD5 manifest JSON.`);
      return;
    }
    if (side === 'left') setLeft(parsed);
    else setRight(parsed);
  }

  return (
    <div className="mt-3 rounded-xl border border-border/70 bg-background p-3 text-xs">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
          <FileDiff size={13} className="text-primary" />
          Compare two dated manifests (backtrace)
        </span>
        <span className="text-[11px] text-muted-foreground">Upload JSON files from sync/</span>
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-dashed border-border px-2.5 py-2 hover:border-primary/50">
          <span className="truncate text-[11px] text-muted-foreground">
            {left ? `Older: ${left.label}` : 'Pick older manifest JSON…'}
          </span>
          <Upload size={12} className="shrink-0 text-primary" />
          <input
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(e) => void handleFile('left', e.target.files?.[0] ?? null)}
          />
        </label>

        <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-dashed border-border px-2.5 py-2 hover:border-primary/50">
          <span className="truncate text-[11px] text-muted-foreground">
            {right
              ? `Newer: ${right.label}`
              : effectiveRight
                ? `Newer: ${effectiveRight.label}`
                : 'Pick newer manifest JSON…'}
          </span>
          <Upload size={12} className="shrink-0 text-primary" />
          <input
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(e) => void handleFile('right', e.target.files?.[0] ?? null)}
          />
        </label>
      </div>

      {error && <p className="mt-2 text-[11px] text-rose-600 dark:text-rose-400">{error}</p>}

      {diff && (
        <div className="mt-2.5 space-y-2">
          <div className="flex flex-wrap gap-2 text-[11px] font-semibold">
            <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 text-emerald-700 dark:text-emerald-300">
              +{diff.added.length} added
            </span>
            <span className="rounded-md bg-amber-500/15 px-2 py-0.5 text-amber-700 dark:text-amber-300">
              ~{diff.changed.length} changed MD5
            </span>
            <span className="rounded-md bg-rose-500/15 px-2 py-0.5 text-rose-700 dark:text-rose-300">
              −{diff.removed.length} removed
            </span>
            <span className="rounded-md bg-muted px-2 py-0.5 text-muted-foreground">
              {diff.unchangedCount} unchanged
            </span>
          </div>

          {(diff.added.length > 0 || diff.changed.length > 0 || diff.removed.length > 0) && (
            <div className="max-h-36 overflow-y-auto rounded-lg border border-border/60 bg-muted/20 p-2 font-mono text-[11px]">
              {diff.added.slice(0, 30).map((e) => (
                <div key={`a-${e.path}`} className="truncate text-emerald-700 dark:text-emerald-300">+ {e.path}</div>
              ))}
              {diff.changed.slice(0, 30).map((e) => (
                <div key={`c-${e.path}`} className="truncate text-amber-700 dark:text-amber-300">
                  ~ {e.path} ({(e.prevMd5 ?? 'none').slice(0, 6)} → {(e.nextMd5 ?? 'none').slice(0, 6)})
                </div>
              ))}
              {diff.removed.slice(0, 30).map((e) => (
                <div key={`r-${e.path}`} className="truncate text-rose-700 dark:text-rose-300">− {e.path}</div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
