import {
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { escapeCsvCell } from "@/lib/csv-escape";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronsRight,
  Contrast,
  Copy,
  Download,
  FileSpreadsheet,
  Info,
  Loader2,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  Search,
  X,
} from "lucide-react";
import {
  DocumentPropertiesModal,
  triggerBlobOrUrlDownload,
  useDocumentBytesLoader,
  withFullQueryParam,
  type DocumentReaderProps,
} from "@/components/lambda-prep/document-reader-shared";
import { buildResourceDownloadUrl } from "@/lib/download-url";
import { MIME_XLSX, getReaderFormatLabel } from "@/lib/document-reader";

interface ParsedSheet {
  name: string;
  headers: string[];
  rows: string[][];
}

const MAX_DISPLAY_ROWS = 500;

export function SpreadsheetReader({
  fileId,
  title,
  mimeType,
  fileSizeBytes,
  md5Checksum,
  createdTime,
  modifiedTime,
  offlineBytes,
  inverted,
  onToggleInverted,
  isFullscreen,
  onToggleFullscreen,
  onCacheSourceChange,
  onQuotaFallback,
  labels,
}: DocumentReaderProps) {
  const shellRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const secondaryMenuRef = useRef<HTMLDivElement>(null);

  const [reloadNonce, setReloadNonce] = useState(0);
  const { status, bytes, errorMsg, isLoadedOffline } = useDocumentBytesLoader({
    fileId,
    fileSizeBytes,
    md5Checksum,
    offlineBytes,
    reloadNonce,
    onCacheSourceChange,
    onQuotaFallback,
  });

  const [sheets, setSheets] = useState<ParsedSheet[]>([]);
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);
  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [filterQuery, setFilterQuery] = useState("");
  const [sortCol, setSortCol] = useState<number | null>(null);
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [fontScale, setFontScale] = useState(1);
  const [copiedCsv, setCopiedCsv] = useState(false);
  const [secondaryMenuOpen, setSecondaryMenuOpen] = useState(false);
  const [docPropsOpen, setDocPropsOpen] = useState(false);

  const downloadUrl = useMemo(
    () => withFullQueryParam(buildResourceDownloadUrl(fileId, "attachment", md5Checksum)),
    [fileId, md5Checksum],
  );

  useEffect(() => {
    setSheets([]);
    setActiveSheetIdx(0);
    setParseError(null);
    setFilterQuery("");
    setSortCol(null);
    setSortDir("asc");
    setSecondaryMenuOpen(false);
    setDocPropsOpen(false);
  }, [fileId]);

  useEffect(() => {
    if (!bytes || status !== "ready") return;
    let cancelled = false;
    setParsing(true);
    setParseError(null);

    (async () => {
      try {
        const XLSX = await import("xlsx");
        if (cancelled) return;
        const wb = XLSX.read(bytes, { type: "array" });
        const parsed: ParsedSheet[] = wb.SheetNames.map((name) => {
          const ws = wb.Sheets[name];
          const aoa = ws
            ? (XLSX.utils.sheet_to_json(ws, { header: 1, defval: "" }) as unknown[][])
            : [];
          const colCount = aoa.reduce((max, row) => Math.max(max, row.length), 0);
          if (aoa.length === 0 || colCount === 0) {
            return { name, headers: [], rows: [] };
          }
          const rawHeaders = aoa[0] ?? [];
          const headers = Array.from({ length: colCount }, (_, idx) => {
            const val = String(rawHeaders[idx] ?? "").trim();
            return val || `Column ${idx + 1}`;
          });
          const rows = aoa.slice(1).map((row) =>
            Array.from({ length: colCount }, (_, idx) => String(row[idx] ?? "")),
          );
          return { name, headers, rows };
        });
        setSheets(parsed);
        setActiveSheetIdx(0);
      } catch (err) {
        if (cancelled) return;
        console.error("Spreadsheet parse failed:", err);
        setParseError("Could not read this spreadsheet. You can download it to view offline.");
      } finally {
        if (!cancelled) setParsing(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [bytes, status]);

  useEffect(() => {
    const shell = shellRef.current;
    const tb = toolbarRef.current;
    if (!shell || !tb) return;
    const sync = () => {
      shell.style.setProperty(
        "--pdf-toolbar-offset",
        `${Math.ceil(tb.getBoundingClientRect().height)}px`,
      );
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(tb);
    return () => ro.disconnect();
  }, [sheets.length]);

  useEffect(() => {
    if (!secondaryMenuOpen && !docPropsOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (secondaryMenuOpen && !secondaryMenuRef.current?.contains(e.target as Node)) {
        setSecondaryMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSecondaryMenuOpen(false);
        setDocPropsOpen(false);
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [docPropsOpen, secondaryMenuOpen]);

  const activeSheet = sheets[activeSheetIdx] ?? null;

  const processedRows = useMemo(() => {
    if (!activeSheet) return [];
    const q = filterQuery.trim().toLowerCase();
    let rows = q
      ? activeSheet.rows.filter((row) => row.some((cell) => cell.toLowerCase().includes(q)))
      : activeSheet.rows;
    if (sortCol !== null) {
      rows = [...rows].sort((a, b) => {
        const av = a[sortCol] ?? "";
        const bv = b[sortCol] ?? "";
        const an = Number(av.replace(/,/g, ""));
        const bn = Number(bv.replace(/,/g, ""));
        const cmp =
          Number.isFinite(an) && Number.isFinite(bn) && av.trim() !== "" && bv.trim() !== ""
            ? an - bn
            : av.localeCompare(bv, undefined, { numeric: true, sensitivity: "base" });
        return sortDir === "asc" ? cmp : -cmp;
      });
    }
    return rows;
  }, [activeSheet, filterQuery, sortCol, sortDir]);

  const visibleRows = processedRows.slice(0, MAX_DISPLAY_ROWS);

  const toggleSort = (colIdx: number) => {
    if (sortCol === colIdx) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortCol(colIdx);
      setSortDir("asc");
    }
  };

  const buildCsvString = () => {
    if (!activeSheet) return "";
    return [
      activeSheet.headers.map((h) => escapeCsvCell(h)).join(","),
      ...processedRows.map((row) => row.map((cell) => escapeCsvCell(cell)).join(",")),
    ].join("\n");
  };

  const handleCopyCsv = async () => {
    const csv = buildCsvString();
    if (!csv) return;
    try {
      await navigator.clipboard.writeText(csv);
      setCopiedCsv(true);
      window.setTimeout(() => setCopiedCsv(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleDownloadCsv = () => {
    const csv = buildCsvString();
    if (!csv) return;
    const baseName = (title || "sheet").replace(/\.[^.]+$/, "");
    const safeSheet = (activeSheet?.name || "data").replace(/[^\w-]+/g, "_");
    const encoded = new TextEncoder().encode(csv);
    triggerBlobOrUrlDownload(encoded, `${baseName}-${safeSheet}.csv`, "text/csv;charset=utf-8");
  };

  const handleDownloadOriginal = () => {
    setSecondaryMenuOpen(false);
    if (bytes) {
      triggerBlobOrUrlDownload(bytes, title || "spreadsheet.xlsx", mimeType || MIME_XLSX);
    } else {
      triggerBlobOrUrlDownload(downloadUrl, title || "spreadsheet.xlsx", mimeType || MIME_XLSX);
    }
  };

  return (
    <div
      ref={shellRef}
      className={`pdf-reader-shell lp-doc-reader-shell${inverted ? " is-inverted" : ""}${isFullscreen ? " is-fullscreen" : ""}`}
      data-testid="spreadsheet-reader"
    >
      <div className="pdf-chrome-wrap" ref={toolbarRef}>
        <div className="pdf-reader-toolbar pdf-fx-toolbar lp-doc-toolbar" role="toolbar" aria-label="Spreadsheet viewer controls">
          <div className="pdf-toolbar-left">
            <span className="lp-doc-format-chip">
              <FileSpreadsheet size={14} aria-hidden="true" />
              <span>{activeSheet ? `${processedRows.length.toLocaleString()} rows` : "Spreadsheet"}</span>
            </span>

            <div className="lp-sheet-search-wrap">
              <Search size={13} className="shrink-0 opacity-65" aria-hidden="true" />
              <input
                type="search"
                value={filterQuery}
                onChange={(e) => setFilterQuery(e.target.value)}
                placeholder="Filter rows…"
                className="lp-sheet-search-input"
                aria-label="Filter spreadsheet rows"
              />
              {filterQuery && (
                <button
                  type="button"
                  className="lp-sheet-clear-btn"
                  onClick={() => setFilterQuery("")}
                  aria-label="Clear filter"
                >
                  <X size={12} />
                </button>
              )}
            </div>

            <div className="pdf-toolbar-group" aria-label="Table density">
              <button
                type="button"
                className="pdf-tb-btn"
                onClick={() => setFontScale((s) => Math.max(0.75, Number((s - 0.1).toFixed(2))))}
                aria-label="Smaller table text"
              >
                <Minus size={14} />
              </button>
              <span className="lp-doc-scale-label tabular-nums">{Math.round(fontScale * 100)}%</span>
              <button
                type="button"
                className="pdf-tb-btn"
                onClick={() => setFontScale((s) => Math.min(1.4, Number((s + 0.1).toFixed(2))))}
                aria-label="Larger table text"
              >
                <Plus size={14} />
              </button>
            </div>
          </div>

          <div className="pdf-toolbar-group pdf-toolbar-actions">
            <button
              type="button"
              className={`pdf-tb-btn${inverted ? " is-active" : ""}`}
              onClick={onToggleInverted}
              aria-pressed={inverted}
              aria-label={inverted ? labels.darkModeOff : labels.darkModeOn}
              title={inverted ? labels.darkModeOff : labels.darkModeOn}
            >
              <Contrast size={15} />
            </button>
            <button
              type="button"
              className="pdf-tb-btn"
              onClick={onToggleFullscreen}
              aria-label={isFullscreen ? labels.exitFullscreen : labels.fullscreen}
              title={isFullscreen ? labels.exitFullscreen : labels.fullscreen}
            >
              {isFullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            </button>
            <div className="pdf-menu-anchor" ref={secondaryMenuRef}>
              <button
                type="button"
                className={`pdf-tb-btn${secondaryMenuOpen ? " is-active" : ""}`}
                onClick={() => setSecondaryMenuOpen((o) => !o)}
                aria-expanded={secondaryMenuOpen}
                aria-haspopup="menu"
                aria-label="More options"
              >
                <ChevronsRight size={16} />
              </button>
              {secondaryMenuOpen && (
                <div className="pdf-layout-popover pdf-fx-secondary-popover" role="menu">
                  <button
                    type="button"
                    role="menuitem"
                    className="pdf-fx-menu-row"
                    onClick={() => {
                      void handleCopyCsv();
                      setSecondaryMenuOpen(false);
                    }}
                  >
                    {copiedCsv ? <Check size={14} /> : <Copy size={14} />}
                    <span>{copiedCsv ? "Copied CSV" : "Copy filtered CSV"}</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="pdf-fx-menu-row"
                    onClick={() => {
                      handleDownloadCsv();
                      setSecondaryMenuOpen(false);
                    }}
                  >
                    <Download size={14} />
                    <span>Export sheet as CSV</span>
                  </button>
                  <button type="button" role="menuitem" className="pdf-fx-menu-row" onClick={handleDownloadOriginal}>
                    <Download size={14} />
                    <span>{labels.download}</span>
                  </button>
                  <div className="pdf-fx-menu-divider" role="separator" />
                  <button
                    type="button"
                    role="menuitem"
                    className="pdf-fx-menu-row"
                    onClick={() => {
                      setSecondaryMenuOpen(false);
                      setDocPropsOpen(true);
                    }}
                  >
                    <Info size={14} />
                    <span>Document properties…</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {sheets.length > 1 && (
          <div className="lp-sheet-tabs" role="tablist" aria-label="Workbook sheets">
            {sheets.map((sheet, idx) => (
              <button
                key={sheet.name}
                type="button"
                role="tab"
                aria-selected={idx === activeSheetIdx}
                className={`lp-sheet-tab${idx === activeSheetIdx ? " is-active" : ""}`}
                onClick={() => {
                  setActiveSheetIdx(idx);
                  setSortCol(null);
                }}
              >
                {sheet.name}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="lp-doc-viewport lp-sheet-viewport">
        {(status === "loading" || parsing) && (
          <div className="pdf-frame-loading" role="status">
            <Loader2 size={22} className="animate-spin" aria-hidden="true" />
            <span>Loading spreadsheet…</span>
          </div>
        )}

        {status === "error" && (
          <div className="pdf-frame-error" role="alert">
            <p>{errorMsg ?? "Could not load this spreadsheet."}</p>
            <button
              type="button"
              className="resource-watch-action-btn"
              onClick={() => setReloadNonce((n) => n + 1)}
            >
              Retry
            </button>
          </div>
        )}

        {status === "ready" && parseError && (
          <div className="lp-doc-inline-warn" role="alert">
            <span>{parseError}</span>
            <button type="button" className="lp-doc-inline-action" onClick={handleDownloadOriginal}>
              Download
            </button>
          </div>
        )}

        {status === "ready" && !parsing && activeSheet && activeSheet.headers.length === 0 && (
          <div className="lp-doc-empty">This sheet is empty.</div>
        )}

        {status === "ready" && !parsing && activeSheet && activeSheet.headers.length > 0 && (
          <div className="lp-sheet-table-wrap" style={{ fontSize: `${fontScale * 0.875}rem` }}>
            <table className="lp-sheet-table">
              <thead>
                <tr>
                  <th className="lp-sheet-row-num" aria-label="Row number">#</th>
                  {activeSheet.headers.map((header, colIdx) => (
                    <th key={colIdx}>
                      <button
                        type="button"
                        className="lp-sheet-sort-btn"
                        onClick={() => toggleSort(colIdx)}
                        title={`Sort by ${header}`}
                      >
                        <span>{header}</span>
                        {sortCol === colIdx &&
                          (sortDir === "asc" ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((row, rIdx) => (
                  <tr key={rIdx}>
                    <td className="lp-sheet-row-num tabular-nums">{rIdx + 1}</td>
                    {row.map((cell, cIdx) => (
                      <td key={cIdx} className="tabular-nums">
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            {processedRows.length > MAX_DISPLAY_ROWS && (
              <p className="lp-sheet-truncated">
                Showing first {MAX_DISPLAY_ROWS.toLocaleString()} of {processedRows.length.toLocaleString()} rows. Filter rows or export CSV to view all.
              </p>
            )}
          </div>
        )}
      </div>

      <DocumentPropertiesModal
        open={docPropsOpen}
        onClose={() => setDocPropsOpen(false)}
        title={title}
        formatLabel={getReaderFormatLabel(title, mimeType)}
        fileId={fileId}
        fileSizeBytes={fileSizeBytes}
        createdTime={createdTime}
        modifiedTime={modifiedTime}
        md5Checksum={md5Checksum}
        isLoadedOffline={isLoadedOffline}
        extraRows={[
          { label: "Sheets", value: sheets.length > 0 ? String(sheets.length) : "—" },
          { label: "Rows in active sheet", value: activeSheet ? activeSheet.rows.length.toLocaleString() : "—" },
        ]}
      />
    </div>
  );
}
