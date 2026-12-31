import { createServerFn, createServerOnlyFn } from "@tanstack/react-start";
import { getEnvVar } from "./db";
import { BoundedStore } from "./rate-limit";
import { constantTimeEquals } from "./secure-compare";
import { clientIp } from "./client-ip";
import {
  assertAllowedAdminOrigin,
  clearAdminSessionCookie,
  hasAdminSession,
  setAdminSessionCookie,
} from "./admin-session";

// No fallback default: an unset ADMIN_PASSCODE must disable admin access
// entirely rather than silently accepting a hardcoded, publicly-visible
// value. See GH issue #7.
//
// Read per request via getEnvVar() instead of caching at module top-level:
// Cloudflare Workers/Pages inject secrets onto the per-request `env` object
// rather than populating `process.env` during module evaluation.
function getAdminPasscode(): string | undefined {
  const value = getEnvVar("ADMIN_PASSCODE")?.trim();
  return value ? value : undefined;
}

// Signs the admin session cookie (see admin-session.ts). A dedicated var is
// preferable so rotating passcodes does not invalidate live sessions, but
// falling back to the passcode keeps existing deployments working and means
// rotating the passcode always invalidates every session.
function getAdminSessionSecret(): string | undefined {
  const value = getEnvVar("ADMIN_SESSION_SECRET")?.trim();
  return value || getAdminPasscode();
}

// ---------------------------------------------------------------------
// Per-IP passcode rate limiting (GH issue #8). In-memory only: resets on
// deploy/restart, which is acceptable for an admin login throttle (it
// isn't a persistent security boundary, just a brake on scripted
// guessing from a single instance). After MAX_ATTEMPTS wrong guesses
// within WINDOW_MS, the IP is locked out for an exponentially increasing
// duration (capped at MAX_LOCKOUT_MS), which keeps resetting as long as
// the attacker keeps guessing.
// ---------------------------------------------------------------------
const MAX_ATTEMPTS = 5;
const WINDOW_MS = 10 * 60 * 1000; // 10 minutes to accumulate failures
const BASE_LOCKOUT_MS = 30 * 1000; // first lockout: 30s
const MAX_LOCKOUT_MS = 15 * 60 * 1000; // cap at 15 minutes

type AttemptRecord = { count: number; firstFailureAt: number; lockUntil: number; lockLevel: number };
// Bounded: one record per IP that has ever failed a passcode, evicting the
// oldest at the cap and dropping records whose lockout and failure window
// have both elapsed (`pruneAttempts`). An unbounded Map here grew by one
// row per spoofed `X-Forwarded-For` value.
const attemptsByIp = new BoundedStore<string, AttemptRecord>(10_000);
const ATTEMPT_SWEEP_MS = 60_000;
let lastAttemptSweep = 0;

function pruneAttempts(now: number): void {
  if (now - lastAttemptSweep < ATTEMPT_SWEEP_MS) return;
  lastAttemptSweep = now;
  attemptsByIp.prune(
    (record) => record.lockUntil <= now && now - record.firstFailureAt > WINDOW_MS
  );
}

function getClientIp(): string {
  return clientIp();
}

function isLockedOut(ip: string): { locked: boolean; retryAfterMs: number } {
  pruneAttempts(Date.now());
  const rec = attemptsByIp.get(ip);
  if (!rec) return { locked: false, retryAfterMs: 0 };
  const remaining = rec.lockUntil - Date.now();
  return remaining > 0 ? { locked: true, retryAfterMs: remaining } : { locked: false, retryAfterMs: 0 };
}

function recordFailure(ip: string): void {
  const now = Date.now();
  const rec = attemptsByIp.get(ip);
  if (!rec || now - rec.firstFailureAt > WINDOW_MS) {
    attemptsByIp.set(ip, { count: 1, firstFailureAt: now, lockUntil: 0, lockLevel: 0 });
    return;
  }
  rec.count += 1;
  if (rec.count >= MAX_ATTEMPTS) {
    rec.lockLevel += 1;
    const lockoutMs = Math.min(BASE_LOCKOUT_MS * 2 ** (rec.lockLevel - 1), MAX_LOCKOUT_MS);
    rec.lockUntil = now + lockoutMs;
    rec.count = 0;
    rec.firstFailureAt = now;
  }
}

function recordSuccess(ip: string): void {
  attemptsByIp.delete(ip);
}

/**
 * Single choke point for every admin passcode check (login screen and
 * every other admin server function alike), so brute-forcing can't
 * bypass the rate limiter by hitting a different endpoint than the login
 * one. Fails closed (never grants access) when ADMIN_PASSCODE isn't
 * configured, instead of falling back to a known default.
 */
function verifyPasscode(passcode: string): { ok: boolean; lockedOutMs?: number } {
  const ip = getClientIp();
  const lock = isLockedOut(ip);
  if (lock.locked) {
    return { ok: false, lockedOutMs: lock.retryAfterMs };
  }
  const adminPasscode = getAdminPasscode();
  if (!adminPasscode) {
    console.warn(
      "[admin] ADMIN_PASSCODE is not set — the admin panel will reject every passcode until it's configured."
    );
    return { ok: false };
  }
  // Constant-time: `===` short-circuits on the first differing byte, which
  // leaks how much of a guess was correct to anyone who can time the request.
  if (constantTimeEquals(passcode, adminPasscode)) {
    recordSuccess(ip);
    return { ok: true };
  }
  recordFailure(ip);
  return { ok: false };
}

export const requirePasscode = createServerOnlyFn(async () => {
  // Cookie only. The passcode is accepted in exactly one place —
  // checkAdminPasscode — and exchanged there for this cookie (GH #3).
  assertAllowedAdminOrigin();
  const secret = getAdminSessionSecret();
  if (secret && (await hasAdminSession(secret))) return;
  throw new Error("Unauthorized");
});

/** Non-throwing check: true when this request holds a valid admin session cookie. */
export const isAdminRequestAuthenticated = createServerOnlyFn(async (): Promise<boolean> => {
  const secret = getAdminSessionSecret();
  if (!secret) return false;
  return hasAdminSession(secret);
});

/** True when this browser already holds a valid admin session cookie. */
export const getAdminSession = createServerFn({ method: "GET" }).handler(async () => {
  const secret = getAdminSessionSecret();
  if (!secret) return { authenticated: false };
  return { authenticated: await hasAdminSession(secret) };
});

/** Locks the panel on this browser without waiting for the TTL to expire. */
export const lockAdminSession = createServerFn({ method: "POST" }).handler(async () => {
  assertAllowedAdminOrigin();
  clearAdminSessionCookie();
  return { ok: true };
});

export const checkAdminPasscode = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = data as { passcode?: unknown };
    if (typeof d?.passcode !== "string" || !d.passcode) throw new Error("Missing passcode");
    return { passcode: d.passcode };
  })
  .handler(async ({ data }) => {
    assertAllowedAdminOrigin();
    const result = verifyPasscode(data.passcode);
    if (result.lockedOutMs) {
      return { ok: false as const, lockedOutSeconds: Math.ceil(result.lockedOutMs / 1000) };
    }
    if (!result.ok) return { ok: false as const };
    // Exchange the passcode for an HttpOnly session cookie here: this is the
    // last request that has to carry the secret (GH issue #3).
    const secret = getAdminSessionSecret();
    if (secret) await setAdminSessionCookie(secret);
    return { ok: true as const };
  });
