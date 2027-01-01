import { AsyncLocalStorage } from "node:async_hooks";

// Structural types matching Cloudflare's D1 runtime binding so we avoid
// pulling @cloudflare/workers-types globals into the browser DOM tsconfig.
export interface D1ResultMeta {
  changes?: number;
  last_row_id?: number;
  [key: string]: unknown;
}

export interface D1Result<T = Record<string, unknown>> {
  results: T[];
  success: boolean;
  meta: D1ResultMeta;
}

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  run<T = Record<string, unknown>>(): Promise<D1Result<T>>;
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch<T = Record<string, unknown>>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]>;
}

export type D1Env = {
  DB?: D1Database | null | undefined;
  [key: string]: unknown;
};

// Request-scoped storage populated in src/server.ts from Cloudflare's `fetch(req, env, ctx)`.
// TanStack Start server functions don't receive `env` directly, so this lets
// `getDb()` and `getEnvVar()` read bindings and secrets safely per request under nodejs_compat.
const dbEnvStorage = new AsyncLocalStorage<D1Env>();

function isD1Database(value: unknown): value is D1Database {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as D1Database).prepare === "function" &&
    typeof (value as D1Database).batch === "function"
  );
}

/**
 * Runs a request handler with the Cloudflare environment bound so server
 * functions calling `getDb()` or `getEnvVar()` can access bindings and secrets.
 */
export function runWithDbEnv<T>(env: unknown, fn: () => T): T {
  const candidate =
    typeof env === "object" && env !== null ? (env as D1Env) : {};
  return dbEnvStorage.run(candidate, fn);
}

function getGlobalEnv(): D1Env | undefined {
  const candidate = (globalThis as { __env__?: unknown }).__env__;
  return typeof candidate === "object" && candidate !== null ? (candidate as D1Env) : undefined;
}

/**
 * Returns the Cloudflare D1 binding (`env.DB`) when passed explicitly or bound
 * to the current request context, or `null` when D1 is not configured.
 */
export function getDb(env?: D1Env): D1Database | null {
  if (env !== undefined) {
    return isD1Database(env.DB) ? env.DB : null;
  }
  const storeDb = dbEnvStorage.getStore()?.DB;
  if (isD1Database(storeDb)) return storeDb;
  const globalDb = getGlobalEnv()?.DB;
  return isD1Database(globalDb) ? globalDb : null;
}

/**
 * Reads a runtime environment variable or secret from the request-scoped
 * Cloudflare `env` binding first, then `globalThis.__env__`, falling back to
 * `process.env` for Node/Vitest. Must be called at request time rather than
 * module top-level because Workers only expose secrets inside `fetch(request, env, ctx)`.
 */
export function getEnvVar(name: string): string | undefined {
  const store = dbEnvStorage.getStore();
  if (store && Object.prototype.hasOwnProperty.call(store, name)) {
    const value = store[name];
    if (typeof value === "string" && value.length > 0) return value;
  }
  const globalEnv = getGlobalEnv();
  if (globalEnv && Object.prototype.hasOwnProperty.call(globalEnv, name)) {
    const value = globalEnv[name];
    if (typeof value === "string" && value.length > 0) return value;
  }
  if (typeof process !== "undefined" && process.env) {
    const value = process.env[name];
    if (typeof value === "string" && value.length > 0) return value;
  }
  return undefined;
}

/** Canonical ISO-8601 UTC timestamp string matching D1's schema default. */
export function nowIso(date: Date = new Date()): string {
  return date.toISOString();
}

/** UTC hour bucket key ('YYYY-MM-DDTHH:00:00.000Z') for rolling 24h view rollups. */
export function hourBucketIso(date: Date = new Date()): string {
  const bucket = new Date(date.getTime());
  bucket.setUTCMinutes(0, 0, 0);
  return bucket.toISOString();
}

/** UTC 2-hour bucket key ('YYYY-MM-DDTHH:00:00.000Z' with even hours 00..22) to halve resource-time D1 writes. */
export function twoHourBucketIso(date: Date = new Date()): string {
  const bucket = new Date(date.getTime());
  bucket.setUTCHours(Math.floor(bucket.getUTCHours() / 2) * 2, 0, 0, 0);
  return bucket.toISOString();
}

const IST_DAY_FORMATTER = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/**
 * Returns today's calendar date in IST as 'YYYY-MM-DD'.
 * Replaces Postgres: (now() AT TIME ZONE 'Asia/Kolkata')::date
 */
export function todayIST(date: Date = new Date()): string {
  const parts = IST_DAY_FORMATTER.formatToParts(date);
  const year = parts.find((p) => p.type === "year")?.value ?? "";
  const month = parts.find((p) => p.type === "month")?.value ?? "";
  const day = parts.find((p) => p.type === "day")?.value ?? "";
  return `${year}-${month}-${day}`;
}

/**
 * Returns the IST calendar date `days` before `date` as 'YYYY-MM-DD'.
 * Replaces Postgres: (now() AT TIME ZONE 'Asia/Kolkata')::date - $n::int
 */
export function daysAgoIST(days: number, date: Date = new Date()): string {
  const anchor = todayIST(date);
  const ms = Date.parse(`${anchor}T00:00:00Z`) - Math.trunc(days) * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * Safe chunk size for SQLite/D1 `IN (?, ...)` lists.
 * Cloudflare D1 limits bound parameters per statement to 100.
 */
export const D1_IN_CHUNK_SIZE = 90;

/** Splits an array into fixed-size chunks for D1's bound-parameter limit. */
export function chunkArray<T>(items: readonly T[], size: number = D1_IN_CHUNK_SIZE): T[][] {
  if (items.length === 0) return [];
  const step = Math.max(1, Math.min(Math.trunc(size), D1_IN_CHUNK_SIZE));
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += step) {
    chunks.push(items.slice(i, i + step));
  }
  return chunks;
}

/** Builds a comma-separated placeholder string ("?, ?, ?") for `IN (...)`. */
export function placeholders(count: number): string {
  if (count <= 0) return "";
  return Array.from({ length: count }, () => "?").join(", ");
}

/**
 * Parses a JSON TEXT column from D1 (defensively accepting an already-parsed
 * object as well). Returns `null` when missing or malformed.
 */
export function parseJsonColumn<T>(value: unknown): T | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "object") return value as T;
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    return JSON.parse(value) as T;
  } catch {
    return null;
  }
}

const CACHE_RANGE_PATTERN =
  /^(30m|1h|6h|12h|24h|today|7d|14d|30d|90d|365d|all|custom:\d{4}-\d{2}-\d{2}:\d{4}-\d{2}-\d{2}(:(hour|day))?)$/;

/**
 * Validates cache keys for `cloudflare_analytics_cache` and
 * `cloudflare_rum_cache` (replaces Postgres regex CHECK omitted in SQLite).
 */
export function isValidCacheRange(range: string): boolean {
  return CACHE_RANGE_PATTERN.test(range);
}
