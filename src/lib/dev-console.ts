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
  | "router"
  | "ai"
  | "stream"
  | "beacon"
  | "ui"
  | "perf";

export type DevConsoleLevel = "ok" | "info" | "warn";

const SCOPE_STYLES: Record<DevConsoleScope, string> = {
  boot: "background:#0f172a;color:#93c5fd;font-weight:700;padding:1px 6px;border-radius:4px",
  sw: "background:#1e293b;color:#38bdf8;font-weight:600;padding:1px 6px;border-radius:4px",
  cache: "background:#2e1065;color:#c4b5fd;font-weight:600;padding:1px 6px;border-radius:4px",
  offline: "background:#064e3b;color:#6ee7b7;font-weight:600;padding:1px 6px;border-radius:4px",
  pdf: "background:#1e3a5f;color:#7dd3fc;font-weight:600;padding:1px 6px;border-radius:4px",
  search: "background:#312e81;color:#c7d2fe;font-weight:600;padding:1px 6px;border-radius:4px",
  storage: "background:#134e4a;color:#5eead4;font-weight:600;padding:1px 6px;border-radius:4px",
  router: "background:#3f3f46;color:#f4f4f5;font-weight:600;padding:1px 6px;border-radius:4px",
  ai: "background:#1d4ed8;color:#dbeafe;font-weight:700;padding:1px 6px;border-radius:4px",
  stream: "background:#0c4a6e;color:#bae6fd;font-weight:600;padding:1px 6px;border-radius:4px",
  beacon: "background:#4c1d95;color:#e9d5ff;font-weight:600;padding:1px 6px;border-radius:4px",
  ui: "background:#7c2d12;color:#fed7aa;font-weight:600;padding:1px 6px;border-radius:4px",
  perf: "background:#14532d;color:#bbf7d0;font-weight:600;padding:1px 6px;border-radius:4px",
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
let globalErrorLoggerInstalled = false;
const loggedOnceKeys = new Set<string>();
const recentSilentErrors = new Map<string, number>();
const SILENT_ERROR_DEDUPE_MS = 15_000;
const MAX_RECENT_SILENT_ERRORS = 120;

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

function shouldLogSilentError(key: string): boolean {
  const now = Date.now();
  const prev = recentSilentErrors.get(key) ?? 0;
  if (now - prev < SILENT_ERROR_DEDUPE_MS) return false;
  if (recentSilentErrors.size >= MAX_RECENT_SILENT_ERRORS) {
    const oldest = recentSilentErrors.keys().next().value;
    if (typeof oldest === "string") recentSilentErrors.delete(oldest);
  }
  recentSilentErrors.set(key, now);
  return true;
}

const HTTP_STATUS_LABELS: Record<number, string> = {
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  408: "Request Timeout",
  409: "Conflict",
  413: "Payload Too Large",
  422: "Unprocessable Entity",
  429: "Too Many Requests",
  499: "Client Closed Request",
  500: "Internal Server Error",
  502: "Bad Gateway",
  503: "Service Unavailable",
  504: "Gateway Timeout",
};

/**
 * Strips secrets, tokens, cookies, emails, and query-param values before
 * printing any diagnostic line to the browser DevTools console.
 */
export function sanitizeConsoleText(raw: string, maxLen = 220): string {
  const cleaned = raw
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [redacted]")
    .replace(/\bnvapi-[A-Za-z0-9_-]{8,}/gi, "[redacted-key]")
    .replace(/\bsk-[A-Za-z0-9_-]{12,}/gi, "[redacted-key]")
    .replace(/\bgh[pousr]_[A-Za-z0-9]{12,}/gi, "[redacted-token]")
    .replace(
      /((?:api[_-]?key|token|secret|passcode|password|authorization|cookie)\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s&,;]+)/gi,
      "$1[redacted]",
    )
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted-email]")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 1)}…`;
}

function stripEndpointQuery(endpoint: string): string {
  const idx = endpoint.indexOf("?");
  return idx >= 0 ? endpoint.slice(0, idx) : endpoint;
}

/**
 * Logs HTTP status failures (429, 502, 503, 504, 500, etc.) cleanly and
 * debuggably in DevTools Console while stripping sensitive details.
 */
export function logHttpError(
  scope: DevConsoleScope | "network",
  info: {
    status: number;
    endpoint: string;
    method?: string;
    elapsedMs?: number;
    retryAfter?: string | null;
    reason?: string;
  },
): void {
  if (!isBrowser()) return;
  const label = HTTP_STATUS_LABELS[info.status] ?? "HTTP Error";
  const method = (info.method ?? "POST").toUpperCase();
  const pathOnly = stripEndpointQuery(info.endpoint);
  const parts = [`HTTP ${info.status} ${label}`, `${method} ${pathOnly}`];
  if (typeof info.elapsedMs === "number" && Number.isFinite(info.elapsedMs) && info.elapsedMs >= 0) {
    parts.push(`${Math.round(info.elapsedMs)}ms`);
  }
  if (info.retryAfter) {
    parts.push(`retry-after: ${sanitizeConsoleText(info.retryAfter, 32)}`);
  }
  const safeReason = info.reason ? sanitizeConsoleText(info.reason, 160) : "";
  const summary = safeReason ? `${parts.join(" · ")} — ${safeReason}` : parts.join(" · ");
  if (!shouldLogSilentError(`http|${scope}|${info.status}|${pathOnly}|${safeReason.slice(0, 80)}`)) {
    return;
  }
  const badge = scope === "network" ? SCOPE_STYLES.stream : SCOPE_STYLES[scope];
  console.error(
    `%cλ ${scope}%c %c✖%c ${summary}`,
    badge,
    "",
    "color:#ef4444;font-weight:700",
    "color:inherit;font-weight:500",
  );
}

/**
 * Logs errors that happen behind the scenes (silent catches, background tasks,
 * unshown runtime/network failures) into the browser DevTools console with deduping.
 */
export function logSilentError(
  scope: DevConsoleScope | "network" | "window",
  context: string,
  error: unknown,
): void {
  if (!isBrowser()) return;
  const rawDetail =
    error instanceof Error
      ? `${error.name}: ${error.message}`
      : typeof error === "string"
        ? error
        : String(error ?? "Unknown error");
  const safeDetail = sanitizeConsoleText(rawDetail, 240);
  if (!shouldLogSilentError(`${scope}|${context}|${safeDetail.slice(0, 140)}`)) return;
  console.error(`[lambda-prep:${scope}] ${sanitizeConsoleText(context, 160)} — ${safeDetail}`);
}

/**
 * Attaches global browser listeners so uncaught errors, failed subresource loads,
 * unhandled Promise rejections, and CSP violations that never appear in the UI
 * are always surfaced in DevTools Console.
 */
export function installGlobalErrorConsoleLogger(): () => void {
  if (!isBrowser() || globalErrorLoggerInstalled) return () => {};
  globalErrorLoggerInstalled = true;

  const onWindowError = (event: Event) => {
    if (event instanceof ErrorEvent) {
      const loc = event.filename ? ` (${event.filename}:${event.lineno}:${event.colno})` : "";
      logSilentError(
        "window",
        `Uncaught error${loc}`,
        event.error ?? event.message ?? "Unknown window error",
      );
      return;
    }
    const target = event.target as HTMLElement | null;
    if (target && target !== (window as unknown)) {
      const tag = target.tagName?.toLowerCase() ?? "resource";
      const src =
        (target as HTMLImageElement | HTMLScriptElement).src ||
        (target as HTMLLinkElement).href ||
        "";
      if (src) {
        logSilentError("network", `Failed to load <${tag}> resource`, src);
      }
    }
  };

  const onUnhandledRejection = (event: PromiseRejectionEvent) => {
    logSilentError("window", "Unhandled promise rejection", event.reason);
  };

  const onCspViolation = (event: SecurityPolicyViolationEvent) => {
    logSilentError(
      "network",
      `CSP blocked ${event.effectiveDirective || event.violatedDirective}`,
      event.blockedURI || "inline",
    );
  };

  window.addEventListener("error", onWindowError, true);
  window.addEventListener("unhandledrejection", onUnhandledRejection);
  window.addEventListener("securitypolicyviolation", onCspViolation);

  return () => {
    globalErrorLoggerInstalled = false;
    window.removeEventListener("error", onWindowError, true);
    window.removeEventListener("unhandledrejection", onUnhandledRejection);
    window.removeEventListener("securitypolicyviolation", onCspViolation);
  };
}

/** Resets module guards for unit tests. */
export function __resetDevConsoleForTests(): void {
  bootBannerLogged = false;
  statusHelperRegistered = false;
  globalErrorLoggerInstalled = false;
  loggedOnceKeys.clear();
  recentSilentErrors.clear();
}
