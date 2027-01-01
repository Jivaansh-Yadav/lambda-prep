import { createServerFn } from '@tanstack/react-start';
import { getDb, nowIso } from './db';
import { ensureV6PromptAndInboxSchema } from './schema-compat-server';
import { sanitizeFlickyUserId } from './flicky-prompt-log';
import {
  buildStreakLeaderboardResult,
  type StreakLeaderboardResult,
  type StreakStatsRowInput,
} from './streak-leaderboard';

interface DbStreakRow {
  user_id: string;
  current_streak: number;
  best_streak: number;
  active_days: number;
  last_active_day: string | null;
  updated_at: string | null;
}

function clampDays(value: unknown): number {
  const n = typeof value === 'number' ? Math.floor(value) : Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(3660, n);
}

function sanitizeDayKey(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : null;
}

/**
 * Persists the current student's streak metrics into D1 `student_streaks`
 * (using read-before-write to skip redundant D1 writes) and returns the ranked
 * anonymous leaderboard (`Student <N>` labels only — raw IDs are stripped server-side).
 */
import { clientIp } from './client-ip';
import { RateLimiter } from './rate-limit';

const streakSyncLimiter = new RateLimiter();
const STREAK_RATE_RULE = { max: 15, windowMs: 5 * 60 * 1000 };

let leaderboardMemoryCache: { expiresAt: number; result: StreakLeaderboardResult } | null = null;
const LEADERBOARD_CACHE_TTL_MS = 45_000;

export const syncAndGetStreakLeaderboard = createServerFn({ method: 'POST' })
  .validator((data: unknown) => {
    const d = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
    const current = clampDays(d.currentStreak);
    const best = Math.max(current, clampDays(d.bestStreak));
    const active = Math.max(current, clampDays(d.activeDays));
    return {
      userId: sanitizeFlickyUserId(d.userId) ?? '',
      currentStreak: current,
      bestStreak: best,
      activeDays: active,
      lastActiveDay: sanitizeDayKey(d.lastActiveDay),
      sync: d.sync !== false,
    };
  })
  .handler(async ({ data }): Promise<StreakLeaderboardResult> => {
    const db = getDb();
    if (!db) {
      return {
        configured: false,
        totalRanked: 0,
        entries: [],
        you: null,
        reason: 'Streak database unavailable right now.',
      };
    }

    const ip = clientIp();
    if (data.sync && streakSyncLimiter.hit(`${ip}:${data.userId}`, STREAK_RATE_RULE).limited) {
      if (leaderboardMemoryCache && Date.now() < leaderboardMemoryCache.expiresAt) {
        return leaderboardMemoryCache.result;
      }
    }

    try {
      await ensureV6PromptAndInboxSchema(db);

      const safeUserId = data.userId;
      const safeBest = Math.max(data.currentStreak, data.bestStreak);

      if (safeUserId && data.sync && (data.currentStreak > 0 || safeBest > 0 || data.activeDays > 0)) {
        const existing = await db
          .prepare(
            `SELECT user_id, current_streak, best_streak, active_days, last_active_day
             FROM student_streaks
             WHERE user_id = ?`,
          )
          .bind(safeUserId)
          .first<DbStreakRow>();

        const mergedBest = Math.max(safeBest, existing?.best_streak ?? 0);
        const mergedActiveDays = Math.max(data.activeDays, existing?.active_days ?? 0);
        const mergedLastDay =
          data.lastActiveDay && (!existing?.last_active_day || data.lastActiveDay > existing.last_active_day)
            ? data.lastActiveDay
            : (existing?.last_active_day ?? null);

        const changed =
          !existing ||
          existing.current_streak !== data.currentStreak ||
          existing.best_streak !== mergedBest ||
          existing.active_days !== mergedActiveDays ||
          existing.last_active_day !== mergedLastDay;

        if (changed) {
          leaderboardMemoryCache = null;
          await db
            .prepare(
              `INSERT INTO student_streaks (
                 user_id, current_streak, best_streak, active_days, last_active_day, updated_at
               ) VALUES (?, ?, ?, ?, ?, ?)
               ON CONFLICT (user_id) DO UPDATE SET
                 current_streak = excluded.current_streak,
                 best_streak = MAX(student_streaks.best_streak, excluded.best_streak),
                 active_days = MAX(student_streaks.active_days, excluded.active_days),
                 last_active_day = COALESCE(excluded.last_active_day, student_streaks.last_active_day),
                 updated_at = excluded.updated_at`,
            )
            .bind(safeUserId, data.currentStreak, mergedBest, mergedActiveDays, mergedLastDay, nowIso())
            .run();
        }
      }

      const [topRes, countRes, meRow] = await Promise.all([
        db
          .prepare(
            `SELECT user_id, current_streak, best_streak, active_days, last_active_day, updated_at
             FROM student_streaks
             WHERE current_streak > 0 OR best_streak > 0 OR active_days > 0
             ORDER BY current_streak DESC, best_streak DESC, active_days DESC, updated_at DESC
             LIMIT 50`,
          )
          .all<DbStreakRow>(),
        db
          .prepare(
            `SELECT COUNT(*) AS total
             FROM student_streaks
             WHERE current_streak > 0 OR best_streak > 0 OR active_days > 0`,
          )
          .first<{ total?: number }>(),
        safeUserId
          ? db
              .prepare(
                `SELECT user_id, current_streak, best_streak, active_days, last_active_day, updated_at
                 FROM student_streaks
                 WHERE user_id = ?`,
              )
              .bind(safeUserId)
              .first<DbStreakRow>()
          : Promise.resolve(null),
      ]);

      const mappedTop: StreakStatsRowInput[] = topRes.results.map((r) => ({
        userId: r.user_id,
        currentStreak: Number(r.current_streak ?? 0),
        bestStreak: Number(r.best_streak ?? 0),
        activeDays: Number(r.active_days ?? 0),
        lastActiveDay: r.last_active_day,
        updatedAt: r.updated_at,
      }));

      let youRankOverride: number | undefined;
      let youRowOverride: StreakStatsRowInput | null = null;
      if (meRow && !mappedTop.some((r) => r.userId === meRow.user_id)) {
        const aheadRow = await db
          .prepare(
            `SELECT COUNT(*) AS ahead
             FROM student_streaks
             WHERE current_streak > ?
                OR (current_streak = ? AND best_streak > ?)
                OR (current_streak = ? AND best_streak = ? AND active_days > ?)`,
          )
          .bind(
            meRow.current_streak,
            meRow.current_streak,
            meRow.best_streak,
            meRow.current_streak,
            meRow.best_streak,
            meRow.active_days,
          )
          .first<{ ahead?: number }>();
        youRankOverride = Number(aheadRow?.ahead ?? 0) + 1;
        youRowOverride = {
          userId: meRow.user_id,
          currentStreak: Number(meRow.current_streak ?? 0),
          bestStreak: Number(meRow.best_streak ?? 0),
          activeDays: Number(meRow.active_days ?? 0),
          lastActiveDay: meRow.last_active_day,
          updatedAt: meRow.updated_at,
        };
      }

      const finalResult = buildStreakLeaderboardResult(mappedTop, safeUserId, {
        limit: 50,
        totalRankedOverride: Number(countRes?.total ?? mappedTop.length),
        youRankOverride,
        youRowOverride,
      });

      leaderboardMemoryCache = {
        expiresAt: Date.now() + LEADERBOARD_CACHE_TTL_MS,
        result: finalResult,
      };

      return finalResult;
    } catch (err) {
      return {
        configured: false,
        totalRanked: 0,
        entries: [],
        you: null,
        reason: err instanceof Error ? err.message : 'Unable to load streak leaderboard.',
      };
    }
  });
