import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Link2,
  Loader2,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ManifestDiffBacktracer } from '@/components/lambda-prep/admin-analytics/manifest-diff-drawer';
import { downloadManifestJson } from '@/lib/browser-folder-sync';
import { SYNC_ARTIFACT_DIRNAME } from '@/lib/cross-sync';
import {
  SYNC_MANIFEST_FILENAME,
  type ExtraDriveSource,
  type Md5AuditReport,
  type SyncFileEntry,
  type SyncManifest,
} from '@/lib/resource-sync';
import { SubDrawer } from './sync-panel-ui';

export function SyncExtraSourcesDrawer({
  open,
  onToggle,
  extraSources,
  extraUrl,
  onExtraUrlChange,
  extraLabel,
  onExtraLabelChange,
  extraTargetPath,
  onExtraTargetPathChange,
  extraScanning,
  isBusy,
  extraError,
  extraNotice,
  rescanningId,
  onAddExtraSource,
  onRescanExtra,
  onRemoveExtra,
}: {
  open: boolean;
  onToggle: () => void;
  extraSources: ExtraDriveSource[];
  extraUrl: string;
  onExtraUrlChange: (v: string) => void;
  extraLabel: string;
  onExtraLabelChange: (v: string) => void;
  extraTargetPath: string;
  onExtraTargetPathChange: (v: string) => void;
  extraScanning: boolean;
  isBusy: boolean;
  extraError: string | null;
  extraNotice: string | null;
  rescanningId: string | null;
  onAddExtraSource: (e: React.FormEvent) => void;
  onRescanExtra: (src: ExtraDriveSource) => void;
  onRemoveExtra: (id: string) => void;
}) {
  return (
    <SubDrawer
      id="drive-extra"
      title="Extra Drive links"
      icon={<Link2 size={13} />}
      badge={
        <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-muted-foreground">
          {extraSources.length}
        </span>
      }
      infoLabel="About Extra Drive links"
      info="Link shared folders or shortcuts outside the main Drive root. Files are scanned recursively and deduplicated by Drive ID and MD5."
      open={open}
      onToggle={onToggle}
    >
      <div className="space-y-3">
        <form onSubmit={onAddExtraSource} className="grid gap-2">
          <Input
            value={extraUrl}
            onChange={(e) => onExtraUrlChange(e.target.value)}
            placeholder="Drive folder URL or ID"
            disabled={extraScanning || isBusy}
            className="h-8 text-xs"
          />
          <div className="grid grid-cols-2 gap-2">
            <Input
              value={extraLabel}
              onChange={(e) => onExtraLabelChange(e.target.value)}
              placeholder="Label"
              disabled={extraScanning || isBusy}
              className="h-8 text-xs"
            />
            <Input
              value={extraTargetPath}
              onChange={(e) => onExtraTargetPathChange(e.target.value)}
              placeholder="Target path (optional)"
              disabled={extraScanning || isBusy}
              className="h-8 text-xs"
            />
          </div>
          <Button type="submit" size="sm" disabled={extraScanning || isBusy} className="h-8 text-xs">
            {extraScanning ? <Loader2 size={12} className="animate-spin" /> : <Plus size={12} />}
            Add folder
          </Button>
        </form>
        {extraError && <p className="text-xs text-rose-600 dark:text-rose-400">{extraError}</p>}
        {extraNotice && <p className="text-xs text-emerald-700 dark:text-emerald-300">{extraNotice}</p>}
        {extraSources.length > 0 && (
          <div className="space-y-1.5">
            {extraSources.map((src) => (
              <div key={src.id} className="flex items-center justify-between gap-2 rounded-lg border border-border/60 bg-background px-2.5 py-1.5 text-xs">
                <div className="min-w-0">
                  <p className="truncate font-medium text-foreground">
                    {src.label} <span className="font-normal text-muted-foreground">({src.files.length})</span>
                  </p>
                  <p className="truncate font-mono text-[10px] text-muted-foreground">{src.targetSubfolderPath}</p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 w-7 p-0"
                    disabled={rescanningId === src.id || isBusy}
                    title={`Rescan ${src.label} from Google Drive`}
                    onClick={() => onRescanExtra(src)}
                    aria-label={`Rescan ${src.label}`}
                  >
                    {rescanningId === src.id ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 w-7 p-0"
                    disabled={isBusy}
                    title={`Remove ${src.label}`}
                    onClick={() => onRemoveExtra(src.id)}
                    aria-label={`Remove ${src.label}`}
                  >
                    <Trash2 size={12} />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </SubDrawer>
  );
}

export function SyncMd5AuditDrawer({
  open,
  onToggle,
  md5Audit,
  auditTab,
  onAuditTabChange,
  auditQuery,
  onAuditQueryChange,
  filteredDuplicates,
  filteredMissing,
  missingLimit,
  onShowMoreMissing,
  copiedMd5,
  onCopyMd5,
  manifestPreviewObj,
  selectedFileCount,
  syncSelectionFiles,
  allFiles,
  lambdaPrepDisplayLabel,
  isBusy,
  manifestNotice,
  onWriteManifestNow,
}: {
  open: boolean;
  onToggle: () => void;
  md5Audit: Md5AuditReport;
  auditTab: 'duplicates' | 'missing' | 'manifest';
  onAuditTabChange: (t: 'duplicates' | 'missing' | 'manifest') => void;
  auditQuery: string;
  onAuditQueryChange: (q: string) => void;
  filteredDuplicates: Md5AuditReport['duplicateGroups'];
  filteredMissing: Md5AuditReport['missingFiles'];
  missingLimit: number;
  onShowMoreMissing: () => void;
  copiedMd5: string | null;
  onCopyMd5: (md5: string) => void;
  manifestPreviewObj: SyncManifest;
  selectedFileCount: number;
  syncSelectionFiles: SyncFileEntry[];
  allFiles: SyncFileEntry[];
  lambdaPrepDisplayLabel: string;
  isBusy: boolean;
  manifestNotice: string | null;
  onWriteManifestNow: () => void;
}) {
  return (
    <SubDrawer
      id="drive-audit"
      title="MD5 audit & duplicates"
      icon={
        md5Audit.missingMd5 > 0 || md5Audit.duplicateGroups.length > 0 ? (
          <ShieldAlert size={13} className="text-amber-600 dark:text-amber-400" />
        ) : (
          <CheckCircle2 size={13} className="text-emerald-600 dark:text-emerald-400" />
        )
      }
      badge={
        <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-muted-foreground">
          {md5Audit.coveragePct}%
        </span>
      }
      infoLabel="About MD5 audit"
      info="Inspect loaded Google Drive files for duplicate MD5 checksums, missing hashes, or preview/write the md5-index.json manifest."
      open={open}
      onToggle={onToggle}
    >
      <div className="space-y-2.5">
        <div className="grid grid-cols-3 gap-1.5 text-center text-[11px]">
          <div className="rounded-lg border border-border/60 bg-background px-2 py-1.5">
            <p className="text-muted-foreground">With MD5</p>
            <p className="font-mono font-semibold text-emerald-700 dark:text-emerald-300">{md5Audit.withMd5}</p>
          </div>
          <div className="rounded-lg border border-border/60 bg-background px-2 py-1.5">
            <p className="text-muted-foreground">Missing</p>
            <p className="font-mono font-semibold text-amber-700 dark:text-amber-300">{md5Audit.missingMd5}</p>
          </div>
          <div className="rounded-lg border border-border/60 bg-background px-2 py-1.5">
            <p className="text-muted-foreground">Duplicates</p>
            <p className="font-mono font-semibold text-rose-600 dark:text-rose-400">{md5Audit.duplicateGroups.length}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {(
            [
              ['duplicates', 'Duplicates'],
              ['missing', 'Missing'],
              ['manifest', 'Manifest'],
            ] as const
          ).map(([k, lbl]) => (
            <button
              key={k}
              type="button"
              onClick={() => onAuditTabChange(k)}
              className={`rounded-lg border px-2 py-1 text-[11px] font-medium ${
                auditTab === k
                  ? 'border-primary/40 bg-primary/12 text-primary'
                  : 'border-border bg-background text-muted-foreground'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>

        {auditTab !== 'manifest' && (
          <Input
            value={auditQuery}
            onChange={(e) => onAuditQueryChange(e.target.value)}
            placeholder="Filter…"
            className="h-7 text-xs"
          />
        )}

        {auditTab === 'duplicates' && (
          <div className="max-h-44 space-y-1.5 overflow-y-auto text-[11px]">
            {filteredDuplicates.length === 0 ? (
              <p className="py-2 text-muted-foreground">No duplicates.</p>
            ) : (
              filteredDuplicates.slice(0, 60).map((g) => (
                <div key={g.md5} className="rounded-lg border border-border/60 bg-background p-2">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onCopyMd5(g.md5)}
                      className="inline-flex items-center gap-1 font-mono text-[10px] hover:text-primary"
                    >
                      {copiedMd5 === g.md5 ? <Check size={10} /> : <Copy size={10} />}
                      {g.md5.slice(0, 14)}…
                    </button>
                    <span className="text-muted-foreground">{g.files.length}×</span>
                  </div>
                  {g.files.map((f) => (
                    <p key={f.relativePath} className="truncate font-mono text-[10px] text-muted-foreground">
                      {f.relativePath}
                    </p>
                  ))}
                </div>
              ))
            )}
          </div>
        )}

        {auditTab === 'missing' && (
          <div className="max-h-44 space-y-1 overflow-y-auto text-[11px]">
            {filteredMissing.length === 0 ? (
              <p className="py-2 text-muted-foreground">All binary files have MD5.</p>
            ) : (
              <>
                {filteredMissing.slice(0, missingLimit).map((f) => (
                  <div key={`${f.id}-${f.relativePath}`} className="flex items-center justify-between gap-2 rounded bg-background px-2 py-1">
                    <span className="flex min-w-0 items-center gap-1 truncate">
                      <AlertTriangle size={10} className="shrink-0 text-amber-500" />
                      <span className="truncate">{f.name}</span>
                    </span>
                    <a href={f.driveUrl} target="_blank" rel="noreferrer" className="shrink-0 text-primary hover:underline">
                      Drive
                    </a>
                  </div>
                ))}
                {filteredMissing.length > missingLimit && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 w-full text-xs"
                    onClick={onShowMoreMissing}
                  >
                    Show more
                  </Button>
                )}
              </>
            )}
          </div>
        )}

        {auditTab === 'manifest' && (
          <div className="space-y-2">
            <p className="text-[11px] text-muted-foreground">
              Includes <strong className="text-foreground">{manifestPreviewObj.summary.totalFiles}</strong> files
              from {selectedFileCount > 0 ? 'selected folders' : 'loaded Drive tree'}.
            </p>
            <div className="flex flex-wrap gap-1.5">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 text-xs"
                disabled={manifestPreviewObj.summary.totalFiles === 0}
                title={`Download ${SYNC_MANIFEST_FILENAME} to your browser`}
                onClick={() => downloadManifestJson(manifestPreviewObj)}
              >
                <Download size={11} />
                Download {SYNC_MANIFEST_FILENAME}
              </Button>
              <Button
                type="button"
                size="sm"
                className="h-7 text-xs"
                disabled={manifestPreviewObj.summary.totalFiles === 0 || isBusy}
                title={`Write ${SYNC_MANIFEST_FILENAME} and dated snapshot directly inside ${lambdaPrepDisplayLabel}/${SYNC_ARTIFACT_DIRNAME}`}
                onClick={onWriteManifestNow}
              >
                Save to {SYNC_ARTIFACT_DIRNAME}/
              </Button>
            </div>
            {manifestNotice && <p className="text-[11px] text-emerald-700 dark:text-emerald-300">{manifestNotice}</p>}
            <ManifestDiffBacktracer
              currentManifest={(selectedFileCount > 0 ? syncSelectionFiles : allFiles).map((f) => ({
                path: f.relativePath,
                md5: f.md5Checksum ?? null,
                size: f.size ?? null,
              }))}
            />
          </div>
        )}
      </div>
    </SubDrawer>
  );
}
