import { useMemo, useState } from "react";
import {
  Download,
  ExternalLink,
  FileWarning,
  Info,
  Maximize2,
  Minimize2,
} from "lucide-react";
import {
  DocumentPropertiesModal,
  triggerBlobOrUrlDownload,
  withFullQueryParam,
  type DocumentReaderProps,
} from "@/components/lambda-prep/document-reader-shared";
import { buildResourceDownloadUrl, isValidDriveFileId } from "@/lib/download-url";
import { getReaderFormatLabel, resolveReaderKind } from "@/lib/document-reader";
import { formatFileSize } from "@/lib/format";

export function UnsupportedFileFallback({
  fileId,
  title,
  mimeType,
  fileSizeBytes,
  md5Checksum,
  createdTime,
  modifiedTime,
  isFullscreen,
  onToggleFullscreen,
  labels,
}: DocumentReaderProps) {
  const [docPropsOpen, setDocPropsOpen] = useState(false);
  const kind = resolveReaderKind(title, mimeType);
  const formatLabel = getReaderFormatLabel(title, mimeType);

  const downloadUrl = useMemo(
    () => withFullQueryParam(buildResourceDownloadUrl(fileId, "attachment", md5Checksum)),
    [fileId, md5Checksum],
  );

  const drivePreviewUrl = isValidDriveFileId(fileId)
    ? `https://drive.google.com/file/d/${encodeURIComponent(fileId.trim())}/view`
    : null;

  return (
    <div
      className={`pdf-reader-shell lp-doc-reader-shell${isFullscreen ? " is-fullscreen" : ""}`}
      data-testid="unsupported-file-fallback"
    >
      <div className="pdf-chrome-wrap">
        <div className="pdf-reader-toolbar pdf-fx-toolbar lp-doc-toolbar" role="toolbar" aria-label="File preview controls">
          <div className="pdf-toolbar-left">
            <span className="lp-doc-format-chip">
              <FileWarning size={14} aria-hidden="true" />
              <span>{formatLabel}</span>
            </span>
          </div>
          <div className="pdf-toolbar-group pdf-toolbar-actions">
            <button
              type="button"
              className="pdf-tb-btn"
              onClick={() => setDocPropsOpen(true)}
              aria-label="Document properties"
              title="Document properties"
            >
              <Info size={15} />
            </button>
            <button
              type="button"
              className="pdf-tb-btn"
              onClick={onToggleFullscreen}
              aria-label={isFullscreen ? labels.exitFullscreen : labels.fullscreen}
            >
              {isFullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            </button>
          </div>
        </div>
      </div>

      <div className="lp-doc-viewport lp-fallback-viewport">
        <div className="lp-fallback-card">
          <div className="lp-fallback-icon">
            <FileWarning size={28} aria-hidden="true" />
          </div>
          <h3>{title}</h3>
          <p className="lp-fallback-meta">
            <span>{formatLabel}</span>
            {fileSizeBytes ? (
              <>
                <span aria-hidden="true">·</span>
                <span>{formatFileSize(fileSizeBytes)}</span>
              </>
            ) : null}
          </p>
          <p className="lp-fallback-desc">
            {kind === "legacy"
              ? "Older binary Office formats (.doc / .ppt / .rtf) aren’t rendered directly in the browser to keep page loads fast and reliable. Download the file to open it in Word, PowerPoint, LibreOffice, or Google Drive."
              : "This file format doesn’t have a built-in browser reader yet. You can download it directly or open it in Google Drive."}
          </p>
          <div className="lp-fallback-actions">
            <button
              type="button"
              className="lp-fallback-primary-btn"
              onClick={() => triggerBlobOrUrlDownload(downloadUrl, title || "resource")}
            >
              <Download size={15} aria-hidden="true" />
              <span>{labels.download}</span>
            </button>
            {drivePreviewUrl && (
              <a
                href={drivePreviewUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="lp-fallback-secondary-btn"
              >
                <ExternalLink size={14} aria-hidden="true" />
                <span>Open in Drive</span>
              </a>
            )}
          </div>
        </div>
      </div>

      <DocumentPropertiesModal
        open={docPropsOpen}
        onClose={() => setDocPropsOpen(false)}
        title={title}
        formatLabel={formatLabel}
        fileId={fileId}
        fileSizeBytes={fileSizeBytes}
        createdTime={createdTime}
        modifiedTime={modifiedTime}
        md5Checksum={md5Checksum}
      />
    </div>
  );
}
