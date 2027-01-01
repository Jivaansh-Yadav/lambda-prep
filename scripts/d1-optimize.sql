-- ============================================================================
-- Lambda Prep D1 Write/Read Optimization Migration (Schema v7)
-- Safe & idempotent index/table upgrade for D1:
--   npx wrangler d1 execute lambda-prep-db --remote --file=scripts/d1-optimize.sql
--
-- For full v5/v6 -> v7 upgrades (adds new user_id / admin reply / streak
-- columns safely via PRAGMA check before applying schema.sql), prefer:
--   node scripts/d1-migrate-v7.mjs --remote
--
-- Based on live D1 insights analysis (d1_logs):
--   - Drops v3 redundant secondary indexes that caused ~30K+ wasted
--     rows_written/day across rollup tables.
--   - Ensures (class_slug, day) and (class_slug, subject, day) indexes exist
--     on resource_daily_views (eliminates 1.98M rows/day trending read bomb).
--   - Ensures outbound_clicks (destination, created_at DESC, entry) index order.
--   - Ensures flicky_student_prompts + student_streaks tables and bumps schema_version = 7.
-- ============================================================================

DROP INDEX IF EXISTS resource_ratings_file_id_idx;
DROP INDEX IF EXISTS page_daily_engagement_day_views_idx;
DROP INDEX IF EXISTS page_daily_engagement_day_active_idx;
DROP INDEX IF EXISTS site_daily_dimensions_day_type_views_idx;
DROP INDEX IF EXISTS search_daily_terms_day_searches_idx;
DROP INDEX IF EXISTS resource_daily_time_day_active_idx;
DROP INDEX IF EXISTS resource_hourly_time_hour_idx;
DROP INDEX IF EXISTS resource_hourly_views_hour_idx;
DROP INDEX IF EXISTS resource_bookmarks_save_count_idx;

-- Replace inverted trending index with both class-level and subject-level prefixes.
DROP INDEX IF EXISTS resource_daily_views_day_class_idx;
CREATE INDEX IF NOT EXISTS resource_daily_views_class_day_idx
  ON resource_daily_views (class_slug, day);
CREATE INDEX IF NOT EXISTS resource_daily_views_class_subject_day_idx
  ON resource_daily_views (class_slug, subject, day);

-- Replace outbound_clicks index order so destination + created_at range jumps cleanly.
DROP INDEX IF EXISTS outbound_clicks_destination_idx;
CREATE INDEX IF NOT EXISTS outbound_clicks_destination_created_idx
  ON outbound_clicks (destination, created_at DESC, entry);

-- Ensure student Flicky prompt analytics table + lean indexes exist.
CREATE TABLE IF NOT EXISTS flicky_student_prompts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  prompt TEXT NOT NULL DEFAULT '',
  has_attachment INTEGER NOT NULL DEFAULT 0 CHECK (has_attachment IN (0, 1)),
  attachment_signal TEXT,
  day TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS flicky_student_prompts_created_idx
  ON flicky_student_prompts (created_at DESC);

CREATE INDEX IF NOT EXISTS flicky_student_prompts_user_created_idx
  ON flicky_student_prompts (user_id, created_at DESC);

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
  'Schema v7: Added student_streaks table/rank index alongside flicky_student_prompts and user inbox columns',
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
)
ON CONFLICT (id) DO UPDATE SET
  version = MAX(schema_version.version, excluded.version),
  notes = excluded.notes,
  applied_at = excluded.applied_at;
