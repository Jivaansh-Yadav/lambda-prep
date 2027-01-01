-- ============================================================================
-- Incremental Schema v6 -> Schema v7 Upgrade Script for Lambda Prep
--
-- For existing Schema v6 databases that already ran d1-migrate-v6.mjs:
--   npx wrangler d1 execute lambda-prep-db --remote --file=scripts/migrate-v6-to-v7.sql
--
-- For older databases (v3/v4/v5) or databases with pre-v7 draft columns, run:
--   node scripts/d1-migrate-v7.mjs --remote
-- ============================================================================

CREATE TABLE IF NOT EXISTS student_streaks (
  user_id TEXT PRIMARY KEY,
  current_streak INTEGER NOT NULL DEFAULT 0,
  best_streak INTEGER NOT NULL DEFAULT 0,
  active_days INTEGER NOT NULL DEFAULT 0,
  last_active_day TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS student_streaks_rank_idx
  ON student_streaks (current_streak DESC, best_streak DESC, active_days DESC);

INSERT INTO schema_version (id, version, notes, applied_at)
VALUES (
  1,
  7,
  'Added student_streaks table and leaderboard rank index (28 tables, 16 lean indexes)',
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
)
ON CONFLICT (id) DO UPDATE SET
  version = MAX(schema_version.version, excluded.version),
  notes = excluded.notes,
  applied_at = excluded.applied_at;
