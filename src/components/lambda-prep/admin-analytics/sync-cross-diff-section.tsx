import {
  Download,
  FileCheck2,
  FileDiff,
  FileJson,
  Loader2,
  Play,
  Search,
  Square,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { downloadJsonFile, type LocalScanProgress } from '@/lib/browser-folder-sync';
import {
  LOCAL_MD5_FILENAME,
  SYNC_ARTIFACT_DIRNAME,
  type CrossSyncDiffReport,
  type LocalMd5Inventory,
} from '@/lib/cross-sync';
import { ADMIN_TONE_STYLES } from './admin-ui';
import { formatSyncBytes } from './sync-panel-helpers';
import { SectionCard } from './sync-panel-ui';

export function SyncCrossVerifySection({
  lambdaPrepDisplayLabel,
  pickerSupported,
  isBusy,
  isTreeBusy,
  selectedFileCount,
  removeExtraLocalFiles,
  crossScanning,
  crossScanProgress,
  crossError,
  localInventory,
  crossDiff,
  isCrossDiffStale,
  crossTab,
  onCrossTabChange,
  crossQuery,
  onCrossQueryChange,
  crossExcludedPaths,
  onToggleExclude,
  onStopScan,
  onRunCrossSyncVerify,
  onApplyChanges,
}: {
  lambdaPrepDisplayLabel: string;
  pickerSupported: boolean;
  isBusy: boolean;
  isTreeBusy: boolean;
  selectedFileCount: number;
  removeExtraLocalFiles: boolean;
  crossScanning: boolean;
  crossScanProgress: LocalScanProgress | null;
  crossError: string | null;
  localInventory: LocalMd5Inventory | null;
  crossDiff: CrossSyncDiffReport | null;
  isCrossDiffStale: boolean;
  crossTab: 'changed' | 'missing' | 'extra' | 'unchanged';
  onCrossTabChange: (t: 'changed' | 'missing' | 'extra' | 'unchanged') => void;
  crossQuery: string;
  onCrossQueryChange: (q: string) => void;
  crossExcludedPaths: Set<string>;
  onToggleExclude: (relPath: string) => void;
  onStopScan: () => void;
  onRunCrossSyncVerify: () => void;
  onApplyChanges: (diff: CrossSyncDiffReport) => void;
}) {
  return (
    <SectionCard
      id="sync-cross-verify"
      title="3. Cross-Sync"
      icon={<FileDiff size={16} />}
      iconClass={ADMIN_TONE_STYLES.violet.iconBg}
      infoLabel="About Cross-Sync section"
      info={
        <>
          <p>
            Dry-run comparison between your PC folder and the selected Google Drive folders. Nothing is modified or
            deleted until you click <strong>Apply changes</strong>.
          </p>
          <p className="mt-1.5">
            Saves <code className="font-mono">{LOCAL_MD5_FILENAME}</code> (and a dated snapshot) inside{' '}
            <strong className="font-mono">{lambdaPrepDisplayLabel}/{SYNC_ARTIFACT_DIRNAME}/</strong> first,
            then flags changed MD5s, missing files, extra local files, and unchanged matches.
          </p>
        </>
      }
      badge={
        crossDiff && (
          <span className="rounded-full bg-primary/12 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-primary">
            {crossDiff.stats.replaceCount + crossDiff.stats.downloadCount + (removeExtraLocalFiles ? crossDiff.stats.extraCount : 0)} pending
          </span>
        )
      }
      actions={
        <>
          {crossScanning ? (
            <Button
              type="button"
              size="sm"
              variant="destructive"
              title="Cancel local MD5 comparison scan"
              onClick={onStopScan}
            >
              <Square size={13} />
              Stop scan
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!pickerSupported || isBusy || isTreeBusy || selectedFileCount === 0}
              title={
                selectedFileCount === 0
                  ? 'Select at least one Drive folder with files first'
                  : 'Hash local files and compare MD5s against selected Google Drive folders'
              }
              onClick={onRunCrossSyncVerify}
            >
              <FileCheck2 size={14} />
              Compare Drive vs Local
            </Button>
          )}
          {crossDiff && !crossScanning && (
            <>
              <Button
                type="button"
                size="sm"
                variant="outline"
                title="Download cross-sync-diff.json report"
                onClick={() => downloadJsonFile('cross-sync-diff.json', crossDiff)}
              >
                <Download size={13} />
                Diff JSON
              </Button>
              {localInventory && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  title={`Download hashed ${LOCAL_MD5_FILENAME} inventory`}
                  onClick={() => downloadJsonFile(LOCAL_MD5_FILENAME, localInventory)}
                >
                  <FileJson size={13} />
                  Local MD5
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                disabled={
                  isBusy ||
                  isCrossDiffStale ||
                  (crossDiff.stats.downloadCount === 0 &&
                    crossDiff.stats.replaceCount === 0 &&
                    (!removeExtraLocalFiles || crossDiff.stats.extraCount === 0))
                }
                title={
                  isCrossDiffStale
                    ? 'Selection changed since last compare — click Compare Drive vs Local again'
                    : 'Download new/changed files and remove extras (if enabled) using this diff'
                }
                onClick={() => onApplyChanges(crossDiff)}
              >
                <Play size={13} />
                Apply changes
              </Button>
            </>
          )}
        </>
      }
    >
      <div className="space-y-3">
        {isCrossDiffStale && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-800 dark:text-amber-200">
            <span>Selected folders or options changed since this comparison. Re-compare before applying.</span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 px-2.5 text-xs"
              disabled={isBusy || isTreeBusy || selectedFileCount === 0}
              onClick={onRunCrossSyncVerify}
            >
              Re-compare
            </Button>
          </div>
        )}

        {crossError && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-700 dark:text-rose-300">
            {crossError}
          </div>
        )}

        {crossScanning && crossScanProgress && (
          <div className="space-y-1.5 rounded-xl border border-primary/30 bg-primary/8 px-3.5 py-2.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 font-medium text-foreground">
                <Loader2 size={13} className="animate-spin text-primary" />
                {crossScanProgress.phase === 'discovering'
                  ? `Scanning… ${crossScanProgress.scanned} files`
                  : `Hashing ${crossScanProgress.scanned} / ${crossScanProgress.total}`}
              </span>
              {crossScanProgress.phase === 'hashing' && crossScanProgress.total > 0 && (
                <span className="tabular-nums text-muted-foreground">
                  {Math.round((crossScanProgress.scanned / crossScanProgress.total) * 100)}%
                </span>
              )}
            </div>
            {crossScanProgress.phase === 'hashing' && crossScanProgress.total > 0 && (
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-primary transition-[width] duration-150"
                  style={{ width: `${Math.min(100, Math.round((crossScanProgress.scanned / crossScanProgress.total) * 100))}%` }}
                />
              </div>
            )}
            <p className="truncate font-mono text-[11px] text-muted-foreground">{crossScanProgress.currentFile}</p>
          </div>
        )}

        {!crossDiff && !crossScanning && (
          <p className="rounded-xl border border-dashed border-border bg-card/40 px-4 py-6 text-center text-xs text-muted-foreground">
            Click <strong>Compare Drive vs Local</strong> to see changed, missing, and extra files before syncing.
          </p>
        )}

        {crossDiff && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div className="rounded-xl border border-border/70 bg-card px-3 py-2">
                <p className="text-[11px] text-muted-foreground">Replace</p>
                <p className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                  {crossDiff.stats.replaceCount}
                </p>
                <p className="text-[10px] text-muted-foreground">{formatSyncBytes(crossDiff.stats.replaceBytes)}</p>
              </div>
              <div className="rounded-xl border border-border/70 bg-card px-3 py-2">
                <p className="text-[11px] text-muted-foreground">Download</p>
                <p className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-primary">
                  {crossDiff.stats.downloadCount}
                </p>
                <p className="text-[10px] text-muted-foreground">{formatSyncBytes(crossDiff.stats.downloadBytes)}</p>
              </div>
              <div className="rounded-xl border border-border/70 bg-card px-3 py-2">
                <p className="text-[11px] text-muted-foreground">
                  Extra {removeExtraLocalFiles ? '(remove)' : '(keep)'}
                </p>
                <p className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                  {crossDiff.stats.extraCount}
                </p>
                <p className="text-[10px] text-muted-foreground">{formatSyncBytes(crossDiff.stats.extraBytes)}</p>
              </div>
              <div className="rounded-xl border border-border/70 bg-card px-3 py-2">
                <p className="text-[11px] text-muted-foreground">Unchanged</p>
                <p className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">
                  {crossDiff.stats.unchangedCount}
                </p>
                <p className="text-[10px] text-muted-foreground">{crossDiff.stats.totalLocalFiles} local</p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Cross-sync diff tabs">
                {(
                  [
                    ['changed', `Changed (${crossDiff.stats.replaceCount})`],
                    ['missing', `New (${crossDiff.stats.downloadCount})`],
                    ['extra', `Extra (${crossDiff.stats.extraCount})`],
                    ['unchanged', `Unchanged (${crossDiff.stats.unchangedCount})`],
                  ] as const
                ).map(([tabKey, label]) => (
                  <button
                    key={tabKey}
                    type="button"
                    role="tab"
                    aria-selected={crossTab === tabKey}
                    onClick={() => onCrossTabChange(tabKey)}
                    className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                      crossTab === tabKey
                        ? 'border-primary/40 bg-primary/12 text-primary'
                        : 'border-border bg-card text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="relative min-w-[160px] flex-1 sm:max-w-[220px]">
                <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={crossQuery}
                  onChange={(e) => onCrossQueryChange(e.target.value)}
                  placeholder="Filter…"
                  className="h-7 pl-8 text-xs"
                />
              </div>
            </div>

            <div className="max-h-64 overflow-y-auto divide-y divide-border/60 rounded-xl border border-border/70 bg-card text-xs">
              {(() => {
                const q = crossQuery.trim().toLowerCase();
                if (crossTab === 'changed') {
                  const rows = crossDiff.toReplace.filter((r) => !q || r.relativePath.toLowerCase().includes(q));
                  if (rows.length === 0) return <p className="p-3 text-muted-foreground">No changed files.</p>;
                  return (
                    <>
                      {rows.slice(0, 150).map((r) => {
                        const checked = !crossExcludedPaths.has(r.relativePath);
                        return (
                          <label key={r.relativePath} className="flex cursor-pointer flex-wrap items-center justify-between gap-2 px-3 py-1.5 hover:bg-muted/30">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => onToggleExclude(r.relativePath)}
                              className="h-3.5 w-3.5 shrink-0 accent-teal-600"
                              aria-label={`Include ${r.relativePath}`}
                            />
                            <span className={`min-w-0 flex-1 truncate font-mono text-[11px] ${checked ? '' : 'line-through opacity-50'}`}>{r.relativePath}</span>
                            <span className="shrink-0 font-mono text-[10px] text-amber-700 dark:text-amber-300">
                              {r.localMd5.slice(0, 8)} → {r.driveMd5 ? r.driveMd5.slice(0, 8) : `${r.driveSize ?? '?'} B`}
                            </span>
                          </label>
                        );
                      })}
                      {rows.length > 150 && (
                        <p className="px-3 py-2 text-[11px] text-muted-foreground">
                          Showing first 150 of {rows.length} items — export Diff JSON for the full list.
                        </p>
                      )}
                    </>
                  );
                }
                if (crossTab === 'missing') {
                  const rows = crossDiff.toDownload.filter((r) => !q || r.relativePath.toLowerCase().includes(q));
                  if (rows.length === 0) return <p className="p-3 text-muted-foreground">No missing files.</p>;
                  return (
                    <>
                      {rows.slice(0, 150).map((r) => {
                        const checked = !crossExcludedPaths.has(r.relativePath);
                        return (
                          <label key={r.relativePath} className="flex cursor-pointer items-center justify-between gap-2 px-3 py-1.5 hover:bg-muted/30">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => onToggleExclude(r.relativePath)}
                              className="h-3.5 w-3.5 shrink-0 accent-teal-600"
                              aria-label={`Include ${r.relativePath}`}
                            />
                            <span className={`min-w-0 flex-1 truncate font-mono text-[11px] ${checked ? '' : 'line-through opacity-50'}`}>{r.relativePath}</span>
                            <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                              {r.driveSize ? formatSyncBytes(r.driveSize) : '—'}
                            </span>
                          </label>
                        );
                      })}
                      {rows.length > 150 && (
                        <p className="px-3 py-2 text-[11px] text-muted-foreground">
                          Showing first 150 of {rows.length} items — export Diff JSON for the full list.
                        </p>
                      )}
                    </>
                  );
                }
                if (crossTab === 'extra') {
                  const rows = crossDiff.extraLocal.filter((r) => !q || r.relativePath.toLowerCase().includes(q));
                  if (rows.length === 0) return <p className="p-3 text-muted-foreground">No extra local files.</p>;
                  return (
                    <>
                      {rows.slice(0, 150).map((r) => {
                        const checked = !crossExcludedPaths.has(r.relativePath);
                        return (
                          <label key={r.relativePath} className="flex cursor-pointer items-center justify-between gap-2 px-3 py-1.5 hover:bg-muted/30">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => onToggleExclude(r.relativePath)}
                              className="h-3.5 w-3.5 shrink-0 accent-rose-600"
                              aria-label={`Include ${r.relativePath}`}
                            />
                            <span className={`min-w-0 flex-1 truncate font-mono text-[11px] text-rose-700 dark:text-rose-300 ${checked ? '' : 'line-through opacity-50'}`}>{r.relativePath}</span>
                            <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                              {r.md5.slice(0, 8)} · {formatSyncBytes(r.size)}
                            </span>
                          </label>
                        );
                      })}
                      {rows.length > 150 && (
                        <p className="px-3 py-2 text-[11px] text-muted-foreground">
                          Showing first 150 of {rows.length} items — export Diff JSON for the full list.
                        </p>
                      )}
                    </>
                  );
                }
                const rows = crossDiff.unchanged.filter((r) => !q || r.relativePath.toLowerCase().includes(q));
                if (rows.length === 0) return <p className="p-3 text-muted-foreground">No unchanged matches.</p>;
                return (
                  <>
                    {rows.slice(0, 150).map((r) => (
                      <div key={r.relativePath} className="flex items-center justify-between gap-2 px-3 py-1.5">
                        <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-foreground/80">{r.relativePath}</span>
                        <span className="shrink-0 font-mono text-[10px] text-emerald-700 dark:text-emerald-300">
                          {r.localMd5.slice(0, 8)} · {formatSyncBytes(r.localSize)}
                        </span>
                      </div>
                    ))}
                    {rows.length > 150 && (
                      <p className="px-3 py-2 text-[11px] text-muted-foreground">
                        Showing first 150 of {rows.length} items — export Diff JSON for the full list.
                      </p>
                    )}
                  </>
                );
              })()}
            </div>
          </div>
        )}
      </div>
    </SectionCard>
  );
}
