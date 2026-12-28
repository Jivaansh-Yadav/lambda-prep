import { useEffect, useRef, useState } from "react";
import { Cloud, HardDrive, MapPin, Zap } from "lucide-react";
import { formatEdgeLocation } from "@/lib/cf-edge-colo";
import type { PdfCacheSource } from "@/lib/pdf-range-transport";

interface CacheSourceMeta {
  key: PdfCacheSource;
  label: string;
  title: string;
  shortDesc: string;
  pillClass: string;
  iconBgClass: string;
  Icon: typeof HardDrive;
}

const CACHE_SOURCE_META: Record<PdfCacheSource, CacheSourceMeta> = {
  browser: {
    key: "browser",
    label: "Offline Cache",
    title: "Saved on your device",
    shortDesc:
      "Stored locally in your browser cache for instant opening, smooth scrolling, and near-zero data usage.",
    pillClass:
      "border-emerald-500/35 bg-emerald-500/12 text-emerald-700 hover:bg-emerald-500/18 dark:text-emerald-300",
    iconBgClass:
      "bg-emerald-500/15 text-emerald-600 dark:bg-emerald-500/20 dark:text-emerald-300",
    Icon: HardDrive,
  },
  hit: {
    key: "hit",
    label: "Edge Cache",
    title: "Lightning-fast regional edge",
    shortDesc:
      "Delivered from nearby distributed regional servers for super-low latency and crisp page jumps.",
    pillClass:
      "border-sky-500/35 bg-sky-500/12 text-sky-700 hover:bg-sky-500/18 dark:text-sky-300",
    iconBgClass:
      "bg-sky-500/15 text-sky-600 dark:bg-sky-500/20 dark:text-sky-300",
    Icon: Zap,
  },
  miss: {
    key: "miss",
    label: "Centralized",
    title: "Streaming from central origin",
    shortDesc:
      "Coming from the centralized server (slightly slower) while caching into nearby regional servers so other students load it fast.",
    pillClass:
      "border-amber-500/35 bg-amber-500/12 text-amber-700 hover:bg-amber-500/18 dark:text-amber-300",
    iconBgClass:
      "bg-amber-500/15 text-amber-600 dark:bg-amber-500/20 dark:text-amber-300",
    Icon: Cloud,
  },
};

const SOURCE_ORDER: readonly PdfCacheSource[] = ["browser", "hit", "miss"];

interface CacheSourceBadgeProps {
  source: PdfCacheSource | null;
  edgeColo?: string | null | undefined;
}

/**
 * Compact colorful delivery-tier badge shown beside the resource title.
 * Hovering or clicking opens a legend popup explaining all three streaming
 * tiers (Offline Cache, Edge Cache, and Centralized origin) plus the serving
 * edge city extracted from the response's 3-letter IATA code.
 */
export function CacheSourceBadge({ source, edgeColo }: CacheSourceBadgeProps) {
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const closeTimerRef = useRef<number | null>(null);

  const clearCloseTimer = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
        setPinned(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        setPinned(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  useEffect(() => clearCloseTimer, []);

  if (!source) return null;

  const active = CACHE_SOURCE_META[source];
  const ActiveIcon = active.Icon;
  const edgeLocation = formatEdgeLocation(edgeColo);
  const badgeLabel =
    source === "hit" && edgeLocation?.code
      ? `${active.label} - ${edgeLocation.code}`
      : active.label;
  const edgeCityCaption = edgeLocation
    ? source === "hit"
      ? `Cached in ${edgeLocation.label}`
      : source === "browser"
        ? `Last cached via ${edgeLocation.label}`
        : `Caching via ${edgeLocation.label}`
    : null;

  return (
    <div
      ref={wrapRef}
      className="relative inline-flex shrink-0 items-center"
      onMouseEnter={() => {
        clearCloseTimer();
        setOpen(true);
      }}
      onMouseLeave={() => {
        if (pinned) return;
        clearCloseTimer();
        closeTimerRef.current = window.setTimeout(() => setOpen(false), 140);
      }}
    >
      <button
        type="button"
        onClick={() => {
          const next = !pinned;
          setPinned(next);
          setOpen(next);
        }}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={`PDF source: ${badgeLabel}. Click for details.`}
        data-testid="pdf-cache-badge"
        data-cache-source={source}
        className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold leading-none transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${active.pillClass}`}
      >
        <ActiveIcon size={13} aria-hidden="true" />
        <span>{badgeLabel}</span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="How this PDF is delivered"
          data-testid="pdf-cache-popover"
          data-edge-colo={edgeLocation?.code}
          className="absolute left-0 top-full z-40 mt-2 w-72 max-w-[calc(100vw-2rem)] rounded-xl border border-border bg-card p-3.5 text-left shadow-xl sm:w-80"
        >
          <p className="text-xs font-semibold text-foreground">
            Delivery Status
          </p>
          <p className="mt-1 text-[11.5px] leading-relaxed text-muted-foreground">
            {active.title} — {active.shortDesc}
          </p>

          {edgeCityCaption && (
            <div
              data-testid="pdf-edge-location"
              className="mt-2.5 flex items-center gap-2 rounded-lg border border-sky-500/25 bg-sky-500/10 px-2.5 py-1.5 text-[11.5px] font-medium text-sky-800 dark:text-sky-200"
            >
              <MapPin size={13} className="shrink-0 text-sky-600 dark:text-sky-300" aria-hidden="true" />
              <span className="min-w-0 truncate">{edgeCityCaption}</span>
            </div>
          )}

          <div className="mt-3 space-y-2 border-t border-border/80 pt-2.5">
            {SOURCE_ORDER.map((key) => {
              const item = CACHE_SOURCE_META[key];
              const ItemIcon = item.Icon;
              const isCurrent = key === source;
              return (
                <div
                  key={key}
                  className={`flex items-start gap-2.5 rounded-lg p-2 ${
                    isCurrent ? "bg-muted/80 ring-1 ring-border" : ""
                  }`}
                >
                  <span
                    className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md ${item.iconBgClass}`}
                  >
                    <ItemIcon size={13} aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-semibold text-foreground">
                        {item.label}
                      </span>
                      {key === "hit" && edgeLocation && (
                        <span className="text-[10.5px] font-medium text-sky-700 dark:text-sky-300">
                          · {edgeLocation.label}
                        </span>
                      )}
                      {isCurrent && (
                        <span className="rounded bg-foreground/10 px-1.5 py-0.5 text-[9.5px] font-semibold uppercase tracking-wide text-foreground">
                          Now
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
                      {item.shortDesc}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
