import { Check, Copy, Download, ExternalLink, FileText, Info, RotateCcw, X } from "lucide-react";
import { doxxmarksUrl } from "@/lib/doxxmarks";
import { formatDate, formatFileSize } from "@/lib/format";
import { isPdfSavedOffline } from "@/lib/offline-pdf-store";
import type { PdfStudyTip } from "@/lib/pdf-study-tips";
import { recordDoxxmarksClick } from "@/lib/outbound-tracking";

export function PdfLoadingOverlay({
  loadingPhase,
  loadingStage,
  loadingTip,
}: {
  loadingPhase: string;
  loadingStage: string;
  loadingTip: PdfStudyTip | null;
}) {
  return (
    <div className="frame-loading pdf-frame-loading" role="status" aria-live="polite">
      <span className="sr-only">{loadingStage}</span>
      <div className="frame-loading-sheet">
        <span className="frame-loading-message" aria-hidden="true">
          <span key={loadingPhase} className="frame-loading-message-text">
            {loadingStage}
          </span>
        </span>
        {loadingTip && (
          <div className="pdf-loading-tip">
            <p className="pdf-loading-tip-text">{loadingTip.text}</p>
            {loadingTip.category === "doxxmarks" && (
              <a
                href={doxxmarksUrl("lp")}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => recordDoxxmarksClick("lp")}
                className="pdf-loading-tip-link"
              >
                Open Doxxmarks →
              </a>
            )}
          </div>
        )}
        <div className="pdf-loading-silhouette-stage" aria-hidden="true">
          <div className="pdf-loading-logo-skeleton">
            <svg viewBox="0 0 512 512" className="pdf-silhouette-svg" focusable="false">
              <defs>
                <g id="pdf-lambda-shape">
                  <circle
                    cx="256"
                    cy="256"
                    r="225"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="22"
                    strokeLinecap="round"
                  />
                  <g transform="translate(256, 256) scale(1.67) translate(-88.26, -96.5)">
                    <path
                      d="M47.243238 12.929372v25.907582h21.335657l8.762858 27.050564-65.14995 100.963372h32.003485l46.48125-68.578894 30.479512 76.960764 48.00522-15.23976-7.61987-23.62162-22.09765 6.85789L87.628587 12.929372H47.243238z"
                      fill="currentColor"
                    />
                  </g>
                </g>
                <linearGradient id="pdf-shimmer-grad-lambda" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="black" />
                  <stop offset="32%" stopColor="black" />
                  <stop offset="50%" stopColor="white" />
                  <stop offset="68%" stopColor="black" />
                  <stop offset="100%" stopColor="black" />
                </linearGradient>
                <mask id="pdf-shimmer-mask-lambda">
                  <rect
                    x="-512"
                    y="-64"
                    width="1536"
                    height="640"
                    fill="url(#pdf-shimmer-grad-lambda)"
                    className="pdf-shimmer-mask-rect"
                  />
                </mask>
              </defs>
              <use href="#pdf-lambda-shape" className="pdf-silhouette-base" />
              <g mask="url(#pdf-shimmer-mask-lambda)">
                <use href="#pdf-lambda-shape" className="pdf-silhouette-wave" />
              </g>
            </svg>
          </div>
        </div>
      </div>
    </div>
  );
}

export function PdfFallbackView({
  fileId,
  title,
  loadError,
  downloadSrc,
  downloadLabel,
  inverted,
  onRetry,
}: {
  fileId: string;
  title: string;
  loadError: string | null;
  downloadSrc: string;
  downloadLabel: string;
  inverted: boolean;
  onRetry: () => void;
}) {
  return (
    <div className="pdf-fallback-wrap bg-background">
      <div
        role="status"
        aria-live="polite"
        className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-b border-amber-500/30 bg-amber-500/12 px-4 py-2.5 text-xs text-foreground"
      >
        <div className="flex min-w-0 items-center gap-2">
          <Info size={15} className="shrink-0 text-amber-500" />
          <p className="leading-snug font-medium">
            {loadError ??
              "The server is currently under heavy load, so we're showing the Google Drive preview instead."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90"
          >
            <RotateCcw size={13} />
            Retry full reader
          </button>
          <a
            href={`https://drive.google.com/file/d/${encodeURIComponent(fileId)}/view`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-semibold text-foreground transition-colors hover:bg-muted"
          >
            <ExternalLink size={13} />
            Open in Drive
          </a>
          <a
            href={downloadSrc}
            download
            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-semibold text-foreground transition-colors hover:bg-muted"
          >
            <Download size={13} />
            {downloadLabel}
          </a>
        </div>
      </div>
      <iframe
        src={`https://drive.google.com/file/d/${encodeURIComponent(fileId)}/preview`}
        title={title}
        allow="autoplay"
        className={inverted ? "resource-pdf-inverted" : undefined}
      />
    </div>
  );
}

export function PdfErrorView({
  loadError,
  downloadSrc,
  onRetry,
}: {
  loadError: string | null;
  downloadSrc: string;
  onRetry: () => void;
}) {
  return (
    <div className="pdf-reader-loading" role="alert">
      <div className="pdf-loading-sheet flex flex-col items-center gap-3 text-center">
        <FileText size={28} className="text-muted-foreground" />
        <p className="max-w-sm text-sm font-medium text-foreground">
          {loadError ?? "Unable to load this PDF right now."}
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3.5 py-2 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90"
          >
            <RotateCcw size={14} />
            Retry
          </button>
          <a
            href={downloadSrc}
            download
            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3.5 py-2 text-xs font-semibold text-foreground transition-colors hover:bg-muted"
          >
            <Download size={14} />
            Download PDF
          </a>
        </div>
      </div>
    </div>
  );
}

export function PdfDocPropsModal({
  title,
  numPages,
  fileSizeBytes,
  createdTime,
  modifiedTime,
  fileId,
  isLoadedOffline,
  isLinearized,
  rotation,
  md5Checksum,
  md5Copied,
  onCopyMd5,
  onClose,
}: {
  title: string;
  numPages: number;
  fileSizeBytes?: number | null | undefined;
  createdTime?: string | null | undefined;
  modifiedTime?: string | null | undefined;
  fileId: string;
  isLoadedOffline: boolean;
  isLinearized: boolean;
  rotation: 0 | 90 | 180 | 270;
  md5Checksum?: string | null | undefined;
  md5Copied: boolean;
  onCopyMd5: () => void;
  onClose: () => void;
}) {
  return (
    <div
      className="pdf-doc-props-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Document Properties"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="pdf-doc-props-card">
        <div className="pdf-doc-props-head">
          <h3>Document Properties</h3>
          <button
            type="button"
            className="pdf-tb-btn"
            onClick={onClose}
            aria-label="Close document properties"
          >
            <X size={15} />
          </button>
        </div>
        <dl className="pdf-doc-props-grid">
          <dt>File name</dt>
          <dd>{title}</dd>
          <dt>Pages</dt>
          <dd>{numPages || "–"}</dd>
          {fileSizeBytes ? (
            <>
              <dt>File size</dt>
              <dd>{formatFileSize(fileSizeBytes)}</dd>
            </>
          ) : null}
          <dt>Created</dt>
          <dd>{formatDate(createdTime ?? null) ?? "—"}</dd>
          <dt>Modified</dt>
          <dd>{formatDate(modifiedTime ?? null) ?? "—"}</dd>
          <dt>Offline copy</dt>
          <dd>{isLoadedOffline || isPdfSavedOffline(fileId) ? "Saved offline" : "Not saved"}</dd>
          <dt>Fast web view</dt>
          <dd>{isLinearized ? "Yes (linearized)" : isLoadedOffline ? "Full local copy" : "Standard"}</dd>
          <dt>Rotation</dt>
          <dd>{rotation}°</dd>
          <dt>Checksum</dt>
          <dd>
            {md5Checksum ? (
              <div className="pdf-doc-props-copy-row">
                <code className="pdf-doc-props-mono" title={md5Checksum}>
                  {md5Checksum}
                </code>
                <button
                  type="button"
                  className={`pdf-doc-props-copy-btn${md5Copied ? " is-copied" : ""}`}
                  onClick={onCopyMd5}
                  aria-label={md5Copied ? "Checksum copied" : "Copy MD5 checksum"}
                  title={md5Copied ? "Copied" : "Copy checksum"}
                  data-testid="pdf-doc-props-copy-md5"
                >
                  {md5Copied ? <Check size={13} /> : <Copy size={13} />}
                  <span>{md5Copied ? "Copied" : "Copy"}</span>
                </button>
              </div>
            ) : (
              "—"
            )}
          </dd>
        </dl>
      </div>
    </div>
  );
}
