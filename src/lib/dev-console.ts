/**
 * Lightweight, styled DevTools console reporter for developers and curious users.
 * SSR-safe: every call is a strict no-op outside a browser window.
 */

export type DevConsoleScope =
  | "boot"
  | "sw"
  | "cache"
  | "offline"
  | "pdf"
  | "search"
  | "storage"
  | "router";

export type DevConsoleLevel = "ok" | "info" | "warn";

const SCOPE_STYLES: Record<DevConsoleScope, string> = {
  boot: "background:#0f172a;color:#93c5fd;font-weight:700;padding:1px 6px;border-radius:4px",
  sw: "background:#1e293b;color:#38bdf8;font-weight:600;padding:1px 6px;border-radius:4px",
  cache: "background:#1e293b;color:#a78bfa;font-weight:600;padding:1px 6px;border-radius:4px",
  offline: "background:#064e3b;color:#6ee7b7;font-weight:600;padding:1px 6px;border-radius:4px",
  pdf: "background:#1e3a5f;color:#7dd3fc;font-weight:600;padding:1px 6px;border-radius:4px",
  search: "background:#312e81;color:#c7d2fe;font-weight:600;padding:1px 6px;border-radius:4px",
  storage: "background:#134e4a;color:#5eead4;font-weight:600;padding:1px 6px;border-radius:4px",
  router: "background:#3f3f46;color:#e4e4e7;font-weight:600;padding:1px 6px;border-radius:4px",
};

const LEVEL_ICON: Record<DevConsoleLevel, { symbol: string; style: string }> = {
  ok: { symbol: "✓", style: "color:#10b981;font-weight:700" },
  info: { symbol: "●", style: "color:#60a5fa;font-weight:700" },
  warn: { symbol: "⚠", style: "color:#f59e0b;font-weight:700" },
};

const TEXT_STYLE = "color:inherit;font-weight:500";
const DETAIL_STYLE = "color:#94a3b8;font-weight:400";

let bootBannerLogged = false;
let statusHelperRegistered = false;
const loggedOnceKeys = new Set<string>();

function isBrowser(): boolean {
  return typeof window !== "undefined" && typeof console !== "undefined";
}

/** Logs a crisp single-line milestone message in the browser console. */
export function logDevEvent(
  scope: DevConsoleScope,
  message: string,
  options?: { level?: DevConsoleLevel; detail?: string; onceKey?: string },
): void {
  if (!isBrowser()) return;
  if (options?.onceKey) {
    if (loggedOnceKeys.has(options.onceKey)) return;
    loggedOnceKeys.add(options.onceKey);
  }
  const level = options?.level ?? "ok";
  const badge = SCOPE_STYLES[scope];
  const icon = LEVEL_ICON[level];
  const detail = options?.detail ? ` · ${options.detail}` : "";
  const fmt = `%cλ ${scope}%c %c${icon.symbol}%c ${message}%c${detail}`;
  const args = [fmt, badge, "", icon.style, TEXT_STYLE, DETAIL_STYLE];
  if (level === "warn") {
    console.warn(...args);
  } else {
    console.info(...args);
  }
}

export interface LambdaRuntimeSnapshot {
  online: boolean;
  route: string;
  offlineCacheTtlDays: number;
  chunkCacheTtlDays: number;
  serviceWorkerActive: boolean;
  offlinePdfCount: number;
  offlineBytes: number;
  chunkCacheEntries: number;
}

/** Registers `window.__lambdaStatus()` so developers can inspect live cache/offline health in DevTools. */
export function registerDevStatusHelper(
  readSnapshot: () => Promise<LambdaRuntimeSnapshot>,
): void {
  if (!isBrowser() || statusHelperRegistered) return;
  statusHelperRegistered = true;
  (window as unknown as { __lambdaStatus?: () => Promise<LambdaRuntimeSnapshot> }).__lambdaStatus =
    async () => {
      const snap = await readSnapshot();
      logDevEvent("boot", "Runtime snapshot ready", {
        level: "info",
        detail: `${snap.offlinePdfCount} offline PDFs · ${snap.chunkCacheEntries} cached chunks · TTL ${snap.offlineCacheTtlDays}d`,
      });
      return snap;
    };
}

/** Prints the one-time Lambda Prep startup banner in DevTools. */
export function logDevBootBanner(meta?: {
  route?: string;
  online?: boolean;
  ttlDays?: number;
}): void {
  if (!isBrowser() || bootBannerLogged) return;
  bootBannerLogged = true;
  const ttl = meta?.ttlDays ?? 7;
  const status = meta?.online === false ? "offline" : "online";
  console.info(
    "%c λ lambda.prep %c %cedge-ready study hub%c\n" +
      "%c  • offline & chunk cache TTL: %c%dd%c\n" +
      "%c  • network: %c%s%c · route: %c%s%c\n" +
      "%c  • tip: run %cawait __lambdaStatus()%c in DevTools for live cache health",
    "background:#2563eb;color:#ffffff;font-weight:800;font-size:12px;padding:2px 8px;border-radius:4px",
    "",
    "color:#64748b;font-weight:500",
    "",
    "color:#94a3b8",
    "color:#10b981;font-weight:600",
    ttl,
    "",
    "color:#94a3b8",
    status === "online" ? "color:#10b981;font-weight:600" : "color:#f59e0b;font-weight:600",
    status,
    "",
    "color:#38bdf8;font-weight:600",
    meta?.route ?? window.location.pathname,
    "",
    "color:#94a3b8",
    "color:#a78bfa;font-weight:600",
    "",
  );
}

/** Resets module guards for unit tests. */
export function __resetDevConsoleForTests(): void {
  bootBannerLogged = false;
  statusHelperRegistered = false;
  loggedOnceKeys.clear();
}
