/**
 * Styled DevTools console reporter + nerd debug preference controller + in-memory
 * ring buffer for the Admin panel's Verbose Logs viewer.
 *
 * Security: every string and metadata value is sanitized to redact keys, tokens,
 * cookies, emails, and prompt/secret fields before console printing or buffering.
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

export type DevConsoleAnyScope = DevConsoleScope | "network" | "window";
export type DevConsoleLevel = "ok" | "info" | "warn" | "error" | "debug";
export type DevConsoleMode = "short" | "verbose";

export interface DevConsolePrefs {
  enabled: boolean;
  mode: DevConsoleMode;
  showTimestamps: boolean;
  showMeta: boolean;
  includeDebug: boolean;
  scopes: Record<DevConsoleAnyScope, boolean>;
}

export interface DevConsoleLogEntry {
  id: number;
  ts: string;
  epochMs: number;
  scope: DevConsoleAnyScope;
  level: DevConsoleLevel;
  message: string;
  detail?: string;
  meta?: Record<string, string | number | boolean | null>;
  verboseOnly?: boolean;
}

export const ALL_DEV_CONSOLE_SCOPES: readonly DevConsoleAnyScope[] = [
  "boot",
  "sw",
  "cache",
  "offline",
  "pdf",
  "search",
  "storage",
  "router",
  "ai",
  "stream",
  "beacon",
  "ui",
  "perf",
  "network",
  "window",
];

const PREFS_STORAGE_KEY = "lp:dev-console-prefs:v1";
const MAX_LOG_BUFFER = 400;

function createDefaultScopes(): Record<DevConsoleAnyScope, boolean> {
  return {
    boot: true,
    sw: true,
    cache: true,
    offline: true,
    pdf: true,
    search: true,
    storage: true,
    router: true,
    ai: true,
    stream: true,
    beacon: true,
    ui: true,
    perf: true,
    network: true,
    window: true,
  };
}

export function createDefaultDevConsolePrefs(): DevConsolePrefs {
  return {
    enabled: true,
    mode: "short",
    showTimestamps: false,
    showMeta: false,
    includeDebug: false,
    scopes: createDefaultScopes(),
  };
}

const SCOPE_STYLES: Record<DevConsoleAnyScope, string> = {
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
  network: "background:#0c4a6e;color:#bae6fd;font-weight:600;padding:1px 6px;border-radius:4px",
  window: "background:#7f1d1d;color:#fecaca;font-weight:700;padding:1px 6px;border-radius:4px",
};

const LEVEL_ICON: Record<DevConsoleLevel, { symbol: string; style: string }> = {
  ok: { symbol: "✓", style: "color:#10b981;font-weight:700" },
  info: { symbol: "●", style: "color:#60a5fa;font-weight:700" },
  debug: { symbol: "◇", style: "color:#a78bfa;font-weight:700" },
  warn: { symbol: "⚠", style: "color:#f59e0b;font-weight:700" },
  error: { symbol: "✖", style: "color:#ef4444;font-weight:700" },
};

const TEXT_STYLE = "color:inherit;font-weight:500";
const DETAIL_STYLE = "color:#94a3b8;font-weight:400";
const SENSITIVE_KEY_RE =
  /(api[_-]?key|token|secret|passcode|password|authorization|cookie|email|prompt|session|credential|auth)/i;

let bootBannerLogged = false;
let statusHelperRegistered = false;
let globalErrorLoggerInstalled = false;
let prefsLoaded = false;
let currentPrefs: DevConsolePrefs = createDefaultDevConsolePrefs();
let nextLogId = 1;
const logBuffer: DevConsoleLogEntry[] = [];
const logListeners = new Set<() => void>();
const prefsListeners = new Set<() => void>();
const loggedOnceKeys = new Set<string>();
const recentSilentErrors = new Map<string, number>();
const SILENT_ERROR_DEDUPE_MS = 15_000;
const MAX_RECENT_SILENT_ERRORS = 120;

function isBrowser(): boolean {
  return typeof window !== "undefined" && typeof console !== "undefined";
}

function loadPrefsIfNeeded(): DevConsolePrefs {
  if (prefsLoaded || !isBrowser()) return currentPrefs;
  prefsLoaded = true;
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return currentPrefs;
    const parsed = JSON.parse(raw) as Partial<DevConsolePrefs>;
    const defaults = createDefaultDevConsolePrefs();
    const mergedScopes = createDefaultScopes();
    if (parsed.scopes && typeof parsed.scopes === "object") {
      for (const s of ALL_DEV_CONSOLE_SCOPES) {
        if (typeof parsed.scopes[s] === "boolean") {
          mergedScopes[s] = parsed.scopes[s];
        }
      }
    }
    currentPrefs = {
      enabled: typeof parsed.enabled === "boolean" ? parsed.enabled : defaults.enabled,
      mode: parsed.mode === "verbose" ? "verbose" : "short",
      showTimestamps:
        typeof parsed.showTimestamps === "boolean" ? parsed.showTimestamps : defaults.showTimestamps,
      showMeta: typeof parsed.showMeta === "boolean" ? parsed.showMeta : defaults.showMeta,
      includeDebug:
        typeof parsed.includeDebug === "boolean" ? parsed.includeDebug : defaults.includeDebug,
      scopes: mergedScopes,
    };
  } catch {
    currentPrefs = createDefaultDevConsolePrefs();
  }
  return currentPrefs;
}

function persistPrefs(): void {
  if (!isBrowser()) return;
  try {
    window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(currentPrefs));
  } catch {
    // ignore storage quota/privacy errors
  }
}

export function getDevConsolePrefs(): DevConsolePrefs {
  const p = loadPrefsIfNeeded();
  return { ...p, scopes: { ...p.scopes } };
}

export function updateDevConsolePrefs(
  patch: Partial<Omit<DevConsolePrefs, "scopes">> & {
    scopes?: Partial<Record<DevConsoleAnyScope, boolean>>;
  },
): DevConsolePrefs {
  const prev = loadPrefsIfNeeded();
  currentPrefs = {
    ...prev,
    ...(typeof patch.enabled === "boolean" ? { enabled: patch.enabled } : {}),
    ...(patch.mode === "short" || patch.mode === "verbose" ? { mode: patch.mode } : {}),
    ...(typeof patch.showTimestamps === "boolean"
      ? { showTimestamps: patch.showTimestamps }
      : {}),
    ...(typeof patch.showMeta === "boolean" ? { showMeta: patch.showMeta } : {}),
    ...(typeof patch.includeDebug === "boolean" ? { includeDebug: patch.includeDebug } : {}),
    scopes: patch.scopes ? { ...prev.scopes, ...patch.scopes } : { ...prev.scopes },
  };
  persistPrefs();
  for (const fn of prefsListeners) fn();
  return getDevConsolePrefs();
}

export function resetDevConsolePrefs(): DevConsolePrefs {
  currentPrefs = createDefaultDevConsolePrefs();
  prefsLoaded = true;
  persistPrefs();
  for (const fn of prefsListeners) fn();
  return getDevConsolePrefs();
}

export function subscribeDevConsolePrefs(listener: () => void): () => void {
  prefsListeners.add(listener);
  return () => {
    prefsListeners.delete(listener);
  };
}

export function getDevConsoleLogs(): readonly DevConsoleLogEntry[] {
  return [...logBuffer];
}

export function clearDevConsoleLogs(): void {
  logBuffer.length = 0;
  for (const fn of logListeners) fn();
}

export function subscribeDevConsoleLogs(listener: () => void): () => void {
  logListeners.add(listener);
  return () => {
    logListeners.delete(listener);
  };
}

export function formatDevConsoleLogsText(entries: readonly DevConsoleLogEntry[] = logBuffer): string {
  return entries
    .map((e) => {
      const metaPart = e.meta && Object.keys(e.meta).length > 0 ? ` ${JSON.stringify(e.meta)}` : "";
      const detailPart = e.detail ? ` · ${e.detail}` : "";
      return `[${e.ts}] [${e.level.toUpperCase()}] [${e.scope}] ${e.message}${detailPart}${metaPart}`;
    })
    .join("\n");
}

/**
 * Strips secrets, tokens, cookies, emails, and query-param values before
 * printing any diagnostic line to the browser DevTools console.
 */
export function sanitizeConsoleText(raw: string, maxLen = 220): string {
  const cleaned = raw
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [redacted]")
    .replace(/\bnvapi-[A-Za-z0-9_-]{8,}/gi, "[redacted-key]")
    .replace(/\bgsk_[A-Za-z0-9_-]{8,}/gi, "[redacted-key]")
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

function sanitizeMeta(
  raw?: Record<string, unknown>,
): Record<string, string | number | boolean | null> | undefined {
  if (!raw) return undefined;
  const out: Record<string, string | number | boolean | null> = {};
  let count = 0;
  for (const [k, v] of Object.entries(raw)) {
    if (count >= 16) break;
    if (SENSITIVE_KEY_RE.test(k)) {
      out[k] = "[redacted]";
    } else if (v === null || v === undefined) {
      out[k] = null;
    } else if (typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v))) {
      out[k] = v;
    } else {
      out[k] = sanitizeConsoleText(String(v), 140);
    }
    count += 1;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function pushLogEntry(entry: Omit<DevConsoleLogEntry, "id" | "ts" | "epochMs">): DevConsoleLogEntry {
  const now = new Date();
  const full: DevConsoleLogEntry = {
    id: nextLogId++,
    ts: now.toISOString(),
    epochMs: now.getTime(),
    ...entry,
  };
  logBuffer.push(full);
  if (logBuffer.length > MAX_LOG_BUFFER) {
    logBuffer.splice(0, logBuffer.length - MAX_LOG_BUFFER);
  }
  for (const fn of logListeners) fn();
  return full;
}

function shouldEmitToBrowserConsole(entry: DevConsoleLogEntry, prefs: DevConsolePrefs): boolean {
  if (!prefs.enabled) return false;
  if (!prefs.scopes[entry.scope]) return false;
  if (entry.level === "debug" && !prefs.includeDebug && prefs.mode !== "verbose") {
    return false;
  }
  if (entry.verboseOnly && prefs.mode !== "verbose") {
    return false;
  }
  return true;
}

function printEntry(entry: DevConsoleLogEntry, prefs: DevConsolePrefs): void {
  if (!shouldEmitToBrowserConsole(entry, prefs)) return;
  const badge = SCOPE_STYLES[entry.scope];
  const icon = LEVEL_ICON[entry.level];
  const timePrefix =
    prefs.showTimestamps || prefs.mode === "verbose"
      ? `${entry.ts.slice(11, 23)} `
      : "";
  const detail = entry.detail ? ` · ${entry.detail}` : "";
  const fmt = `%cλ ${entry.scope}%c %c${icon.symbol}%c %c${timePrefix}%c${entry.message}%c${detail}`;
  const args: unknown[] = [
    fmt,
    badge,
    "",
    icon.style,
    "",
    DETAIL_STYLE,
    TEXT_STYLE,
    DETAIL_STYLE,
  ];
  if (entry.meta && (prefs.showMeta || prefs.mode === "verbose")) {
    args.push(entry.meta);
  }
  if (entry.level === "error") {
    console.error(...args);
  } else if (entry.level === "warn") {
    console.warn(...args);
  } else if (entry.level === "debug") {
    console.debug(...args);
  } else {
    console.info(...args);
  }
}

/** Logs a crisp milestone or verbose diagnostic message in the browser console & Admin log buffer. */
export function logDevEvent(
  scope: DevConsoleScope,
  message: string,
  options?: {
    level?: DevConsoleLevel;
    detail?: string;
    meta?: Record<string, unknown>;
    verboseOnly?: boolean;
    onceKey?: string;
  },
): void {
  if (!isBrowser()) return;
  if (options?.onceKey) {
    if (loggedOnceKeys.has(options.onceKey)) return;
    loggedOnceKeys.add(options.onceKey);
  }
  const safeMessage = sanitizeConsoleText(message, 200);
  const safeDetail = options?.detail ? sanitizeConsoleText(options.detail, 220) : undefined;
  const safeMeta = sanitizeMeta(options?.meta);
  const entry = pushLogEntry({
    scope,
    level: options?.level ?? "ok",
    message: safeMessage,
    detail: safeDetail,
    meta: safeMeta,
    verboseOnly: options?.verboseOnly,
  });
  printEntry(entry, loadPrefsIfNeeded());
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

/** Registers `window.__lambdaStatus()` and `window.__lambdaDebug` controls in DevTools. */
export function registerDevStatusHelper(
  readSnapshot: () => Promise<LambdaRuntimeSnapshot>,
): void {
  if (!isBrowser() || statusHelperRegistered) return;
  statusHelperRegistered = true;
  const win = window as unknown as {
    __lambdaStatus?: () => Promise<LambdaRuntimeSnapshot>;
    __lambdaDebug?: Record<string, unknown>;
  };
  win.__lambdaStatus = async () => {
    const snap = await readSnapshot();
    logDevEvent("boot", "Runtime snapshot ready", {
      level: "info",
      detail: `${snap.offlinePdfCount} offline PDFs · ${snap.chunkCacheEntries} cached chunks · TTL ${snap.offlineCacheTtlDays}d`,
      meta: snap as unknown as Record<string, unknown>,
    });
    return snap;
  };
  win.__lambdaDebug = {
    prefs: () => getDevConsolePrefs(),
    setMode: (mode: DevConsoleMode) => updateDevConsolePrefs({ mode }),
    enable: () => updateDevConsolePrefs({ enabled: true }),
    disable: () => updateDevConsolePrefs({ enabled: false }),
    timestamps: (on: boolean) => updateDevConsolePrefs({ showTimestamps: Boolean(on) }),
    meta: (on: boolean) => updateDevConsolePrefs({ showMeta: Boolean(on) }),
    debug: (on: boolean) => updateDevConsolePrefs({ includeDebug: Boolean(on) }),
    enableScope: (scope: DevConsoleAnyScope) => updateDevConsolePrefs({ scopes: { [scope]: true } }),
    disableScope: (scope: DevConsoleAnyScope) => updateDevConsolePrefs({ scopes: { [scope]: false } }),
    logs: () => getDevConsoleLogs(),
    exportText: () => formatDevConsoleLogsText(),
    clear: () => clearDevConsoleLogs(),
    reset: () => resetDevConsolePrefs(),
    help: () => ({
      commands: [
        "await __lambdaStatus()",
        "__lambdaDebug.setMode('verbose' | 'short')",
        "__lambdaDebug.enable() / .disable()",
        "__lambdaDebug.timestamps(true|false)",
        "__lambdaDebug.meta(true|false)",
        "__lambdaDebug.debug(true|false)",
        "__lambdaDebug.disableScope('beacon') / .enableScope('beacon')",
        "__lambdaDebug.logs() / .exportText() / .clear()",
        "__lambdaDebug.reset()",
      ],
    }),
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
  const prefs = loadPrefsIfNeeded();
  const ttl = meta?.ttlDays ?? 7;
  const status = meta?.online === false ? "offline" : "online";
  pushLogEntry({
    scope: "boot",
    level: "info",
    message: "App booted",
    detail: `mode=${prefs.mode} · ${status} · route=${meta?.route ?? window.location.pathname} · ttl=${ttl}d`,
  });
  if (!prefs.enabled) return;
  console.info(
    "%c λ lambda.prep %c %cedge-ready study hub%c\n" +
      "%c  • offline & chunk cache TTL: %c%dd%c · log mode: %c%s%c\n" +
      "%c  • network: %c%s%c · route: %c%s%c\n" +
      "%c  • nerds: %c__lambdaDebug.help()%c or %cawait __lambdaStatus()%c",
    "background:#2563eb;color:#ffffff;font-weight:800;font-size:12px;padding:2px 8px;border-radius:4px",
    "",
    "color:#64748b;font-weight:500",
    "",
    "color:#94a3b8",
    "color:#10b981;font-weight:600",
    ttl,
    "",
    "color:#a78bfa;font-weight:600",
    prefs.mode,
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
  const entry = pushLogEntry({
    scope,
    level: "error",
    message: summary,
    meta: sanitizeMeta({
      status: info.status,
      method,
      endpoint: pathOnly,
      elapsedMs: info.elapsedMs,
    }),
  });
  printEntry(entry, loadPrefsIfNeeded());
}

/**
 * Logs errors that happen behind the scenes (silent catches, background tasks,
 * unshown runtime/network failures) into the browser DevTools console & Admin buffer.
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
  const safeContext = sanitizeConsoleText(context, 160);
  const safeDetail = sanitizeConsoleText(rawDetail, 240);
  if (!shouldLogSilentError(`${scope}|${safeContext}|${safeDetail.slice(0, 140)}`)) return;
  const entry = pushLogEntry({
    scope,
    level: "error",
    message: safeContext,
    detail: safeDetail,
  });
  printEntry(entry, loadPrefsIfNeeded());
}

/**
 * Attaches global browser listeners so uncaught errors, failed subresource loads,
 * unhandled Promise rejections, and CSP violations that never appear in the UI
 * are always surfaced in DevTools Console and Admin logs.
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

/** Resets module guards, preferences, and log buffer for unit tests. */
export function __resetDevConsoleForTests(): void {
  bootBannerLogged = false;
  statusHelperRegistered = false;
  globalErrorLoggerInstalled = false;
  prefsLoaded = false;
  currentPrefs = createDefaultDevConsolePrefs();
  logBuffer.length = 0;
  nextLogId = 1;
  loggedOnceKeys.clear();
  recentSilentErrors.clear();
}
