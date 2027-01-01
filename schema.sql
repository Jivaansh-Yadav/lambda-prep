-- ============================================================================
-- Cloudflare D1 (SQLite) Schema for lambda-prep — Schema v6
-- Fresh, idempotent, write/read-optimized DDL for ALL 27 active tables.
--
-- Fresh database:
--   npx wrangler d1 execute lambda-prep-db --remote --file=schema.sql
--
-- Existing database upgrade (safely adds missing v6 columns via PRAGMA check
-- before creating indexes, then applies schema.sql and verifies v6):
--   node scripts/d1-migrate-v6.mjs --remote
--
-- What changed in v6 (building on v5 live D1 insights optimizations):
--   1. Kept all 26 core tables + added flicky_student_prompts (27 tables total)
--      with low-write indexes on (created_at DESC) and (user_id, created_at DESC).
--   2. Added user_id & admin response columns across resource_contributions
--      (user_id, review_note), contact_messages (user_id, admin_reply,
--      replied_at), and resource_issues (user_id, admin_reply) plus 3 lean
--      user_id lookup indexes for Fliky personal student notifications.
--   3. Preserved all v5 read/write optimizations: dropped 11 redundant/inverted
--      indexes, kept resource_daily_views_class_subject_day_idx and
--      outbound_clicks_destination_created_idx (15 lean indexes total).
--   4. Bumped schema_version to version = 6.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 0. Cleanup legacy/redundant indexes (safe no-ops on fresh databases)
-- ----------------------------------------------------------------------------
DROP INDEX IF EXISTS resource_ratings_file_id_idx;
DROP INDEX IF EXISTS page_daily_engagement_day_views_idx;
DROP INDEX IF EXISTS page_daily_engagement_day_active_idx;
DROP INDEX IF EXISTS site_daily_dimensions_day_type_views_idx;
DROP INDEX IF EXISTS search_daily_terms_day_searches_idx;
DROP INDEX IF EXISTS resource_daily_time_day_active_idx;
DROP INDEX IF EXISTS resource_hourly_time_hour_idx;
DROP INDEX IF EXISTS resource_hourly_views_hour_idx;
DROP INDEX IF EXISTS resource_bookmarks_save_count_idx;
DROP INDEX IF EXISTS resource_daily_views_day_class_idx;
DROP INDEX IF EXISTS outbound_clicks_destination_idx;

-- ----------------------------------------------------------------------------
-- 1. Content counters & community feedback
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS resource_ratings (
  file_id TEXT NOT NULL,
  voter_id TEXT NOT NULL,
  rating INTEGER NOT NULL CHECK (rating >= 1 AND rating <= 5),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (file_id, voter_id)
);

CREATE TABLE IF NOT EXISTS resource_views (
  file_id TEXT PRIMARY KEY,
  view_count INTEGER NOT NULL DEFAULT 0,
  last_viewed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS resource_daily_views (
  file_id TEXT NOT NULL,
  day TEXT NOT NULL, -- 'YYYY-MM-DD' in IST
  view_count INTEGER NOT NULL DEFAULT 0,
  class_slug TEXT,
  subject TEXT,
  source TEXT,
  file_name TEXT,
  PRIMARY KEY (file_id, day)
);

CREATE TABLE IF NOT EXISTS resource_hourly_views (
  file_id TEXT NOT NULL,
  hour TEXT NOT NULL, -- UTC hour bucket 'YYYY-MM-DDTHH:00:00.000Z'
  view_count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (file_id, hour)
);

CREATE TABLE IF NOT EXISTS resource_daily_time (
  file_id TEXT NOT NULL,
  day TEXT NOT NULL, -- 'YYYY-MM-DD' in IST
  active_ms INTEGER NOT NULL DEFAULT 0,
  sessions INTEGER NOT NULL DEFAULT 0,
  last_active_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  class_slug TEXT,
  subject TEXT,
  source TEXT,
  file_name TEXT,
  PRIMARY KEY (file_id, day)
);

CREATE TABLE IF NOT EXISTS resource_hourly_time (
  file_id TEXT NOT NULL,
  hour TEXT NOT NULL, -- UTC hour bucket 'YYYY-MM-DDTHH:00:00.000Z'
  active_ms INTEGER NOT NULL DEFAULT 0,
  sessions INTEGER NOT NULL DEFAULT 0,
  last_active_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (file_id, hour)
);

CREATE TABLE IF NOT EXISTS resource_shares (
  file_id TEXT PRIMARY KEY,
  share_count INTEGER NOT NULL DEFAULT 0,
  last_shared_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS resource_comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  file_id TEXT NOT NULL,
  voter_id TEXT,
  body TEXT NOT NULL CHECK (length(body) >= 1 AND length(body) <= 2000),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS resource_contributions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  submission_type TEXT NOT NULL CHECK (submission_type IN ('upload', 'drive_link')),
  file_name TEXT NOT NULL,
  class_slug TEXT NOT NULL,
  subject TEXT NOT NULL,
  description TEXT,
  contributor_alias TEXT,
  drive_file_id TEXT,
  drive_file_link TEXT,
  shared_drive_link TEXT,
  contact_method TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reviewed_at TEXT,
  user_id TEXT,
  review_note TEXT
);

CREATE TABLE IF NOT EXISTS contact_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  subject TEXT NOT NULL,
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'unread',
  reviewed_at TEXT,
  social_handle TEXT,
  user_id TEXT,
  admin_reply TEXT,
  replied_at TEXT
);

-- ----------------------------------------------------------------------------
-- 2. Attribution
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS campaign_visits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source TEXT NOT NULL,
  medium TEXT,
  campaign TEXT,
  content TEXT,
  term TEXT,
  landing_path TEXT,
  referrer_host TEXT,
  country TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS outbound_clicks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  destination TEXT NOT NULL,
  entry TEXT NOT NULL,
  board TEXT,
  class_slug TEXT,
  subject TEXT,
  path TEXT,
  country TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- ----------------------------------------------------------------------------
-- 3. Integrations (single row each; id = 1)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS drive_integration (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  service_account_json TEXT NOT NULL,
  folder_id TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  oauth_client_id TEXT,
  oauth_client_secret TEXT,
  oauth_refresh_token TEXT
);

CREATE TABLE IF NOT EXISTS github_integration (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  pat TEXT NOT NULL,
  owner TEXT NOT NULL,
  repo TEXT NOT NULL,
  workflow_file TEXT NOT NULL,
  ref TEXT NOT NULL DEFAULT 'main',
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS cloudflare_integration (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  account_id TEXT NOT NULL,
  rum_api_token TEXT NOT NULL,
  rum_site_tag TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- ----------------------------------------------------------------------------
-- 4. Admin analytics caches (low write volume; range validated server-side)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cloudflare_analytics_cache (
  range TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  fetched_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS cloudflare_rum_cache (
  range TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  fetched_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- ----------------------------------------------------------------------------
-- 5. Site-wide engagement daily & hourly rollups
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS site_daily_stats (
  day TEXT PRIMARY KEY, -- 'YYYY-MM-DD' in IST
  page_views INTEGER NOT NULL DEFAULT 0,
  sessions INTEGER NOT NULL DEFAULT 0,
  bounce_sessions INTEGER NOT NULL DEFAULT 0,
  active_ms INTEGER NOT NULL DEFAULT 0,
  scroll_pct_sum INTEGER NOT NULL DEFAULT 0,
  scrolled_50_views INTEGER NOT NULL DEFAULT 0,
  resource_opens INTEGER NOT NULL DEFAULT 0,
  searches INTEGER NOT NULL DEFAULT 0,
  outbound_clicks INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS page_daily_engagement (
  day TEXT NOT NULL, -- 'YYYY-MM-DD' in IST
  path TEXT NOT NULL,
  section TEXT NOT NULL DEFAULT 'other',
  page_views INTEGER NOT NULL DEFAULT 0,
  entry_sessions INTEGER NOT NULL DEFAULT 0,
  bounce_sessions INTEGER NOT NULL DEFAULT 0,
  active_ms INTEGER NOT NULL DEFAULT 0,
  scroll_pct_sum INTEGER NOT NULL DEFAULT 0,
  scrolled_50_views INTEGER NOT NULL DEFAULT 0,
  resource_opens INTEGER NOT NULL DEFAULT 0,
  searches INTEGER NOT NULL DEFAULT 0,
  outbound_clicks INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, path)
);

CREATE TABLE IF NOT EXISTS site_daily_dimensions (
  day TEXT NOT NULL, -- 'YYYY-MM-DD' in IST
  dim_type TEXT NOT NULL CHECK (dim_type IN ('device', 'country', 'referrer', 'section')),
  dim_value TEXT NOT NULL,
  views INTEGER NOT NULL DEFAULT 0,
  sessions INTEGER NOT NULL DEFAULT 0,
  active_ms INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, dim_type, dim_value)
);

CREATE TABLE IF NOT EXISTS search_daily_terms (
  day TEXT NOT NULL, -- 'YYYY-MM-DD' in IST
  term TEXT NOT NULL,
  searches INTEGER NOT NULL DEFAULT 0,
  last_searched_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (day, term)
);

CREATE TABLE IF NOT EXISTS site_hourly_stats (
  hour TEXT PRIMARY KEY, -- UTC hour ISO 'YYYY-MM-DDTHH:00:00.000Z'
  page_views INTEGER NOT NULL DEFAULT 0,
  sessions INTEGER NOT NULL DEFAULT 0,
  bounce_sessions INTEGER NOT NULL DEFAULT 0,
  active_ms INTEGER NOT NULL DEFAULT 0,
  resource_opens INTEGER NOT NULL DEFAULT 0,
  searches INTEGER NOT NULL DEFAULT 0,
  outbound_clicks INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- ----------------------------------------------------------------------------
-- 6. Student-reported resource issues
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS resource_issues (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  file_id TEXT NOT NULL,
  file_name TEXT NOT NULL,
  class_label TEXT,
  page_url TEXT,
  issue_type TEXT NOT NULL CHECK (issue_type IN ('broken_link', 'wrong_paper', 'typo', 'missing_pages', 'other')),
  details TEXT NOT NULL,
  reporter_email TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reviewing', 'resolved', 'dismissed')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  user_id TEXT,
  admin_reply TEXT
);

-- Student Fliky Talkie prompt logs (stores prompt text, file badge signal, and response status — never files)
CREATE TABLE IF NOT EXISTS flicky_student_prompts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  prompt TEXT NOT NULL DEFAULT '',
  has_attachment INTEGER NOT NULL DEFAULT 0 CHECK (has_attachment IN (0, 1)),
  attachment_signal TEXT,
  responded INTEGER NOT NULL DEFAULT 1 CHECK (responded IN (0, 1)),
  http_status INTEGER,
  day TEXT NOT NULL, -- 'YYYY-MM-DD' in IST
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- ----------------------------------------------------------------------------
-- 7. Aggregate bookmark analytics (privacy-safe — no personal lists stored)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS resource_bookmarks (
  file_id TEXT PRIMARY KEY,
  save_count INTEGER NOT NULL DEFAULT 0,
  unsave_count INTEGER NOT NULL DEFAULT 0,
  last_bookmarked_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS bookmark_daily_stats (
  day TEXT PRIMARY KEY, -- 'YYYY-MM-DD' in IST
  saves INTEGER NOT NULL DEFAULT 0,
  unsaves INTEGER NOT NULL DEFAULT 0,
  labels_created INTEGER NOT NULL DEFAULT 0,
  share_links_created INTEGER NOT NULL DEFAULT 0,
  imports INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- ----------------------------------------------------------------------------
-- 8. Lean, high-ROI indexes ONLY (15 total — zero write-amplification waste)
-- ----------------------------------------------------------------------------

-- Campaign attribution queries (Admin Panel)
CREATE INDEX IF NOT EXISTS campaign_visits_created_at_idx
  ON campaign_visits (created_at DESC);

CREATE INDEX IF NOT EXISTS campaign_visits_source_idx
  ON campaign_visits (source, created_at DESC);

-- Outbound click queries (Admin Panel + Doxxmarks report)
CREATE INDEX IF NOT EXISTS outbound_clicks_created_at_idx
  ON outbound_clicks (created_at DESC);

-- Replaces legacy (destination, entry, created_at DESC) — covers
-- WHERE destination = 'doxxmarks' AND created_at >= ? AND created_at < ?
CREATE INDEX IF NOT EXISTS outbound_clicks_destination_created_idx
  ON outbound_clicks (destination, created_at DESC, entry);

-- Comments per file (newest first)
CREATE INDEX IF NOT EXISTS resource_comments_file_created_idx
  ON resource_comments (file_id, created_at DESC);

-- Admin review queues
CREATE INDEX IF NOT EXISTS resource_contributions_status_idx
  ON resource_contributions (status, created_at DESC);

CREATE INDEX IF NOT EXISTS resource_issues_status_created_idx
  ON resource_issues (status, created_at DESC);

CREATE INDEX IF NOT EXISTS resource_issues_file_id_idx
  ON resource_issues (file_id);

-- Trending queries: class-level AND subject-level 7-day lookups
-- Neither index includes view_count, so incrementing view_count on conflict
-- does NOT rewrite either index.
CREATE INDEX IF NOT EXISTS resource_daily_views_class_day_idx
  ON resource_daily_views (class_slug, day);

CREATE INDEX IF NOT EXISTS resource_daily_views_class_subject_day_idx
  ON resource_daily_views (class_slug, subject, day);

-- Student prompt analytics & per-user Fliky notification lookups (low write volume)
CREATE INDEX IF NOT EXISTS flicky_student_prompts_created_idx
  ON flicky_student_prompts (created_at DESC);

CREATE INDEX IF NOT EXISTS flicky_student_prompts_user_created_idx
  ON flicky_student_prompts (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS resource_contributions_user_id_idx
  ON resource_contributions (user_id);

CREATE INDEX IF NOT EXISTS contact_messages_user_id_idx
  ON contact_messages (user_id);

CREATE INDEX IF NOT EXISTS resource_issues_user_id_idx
  ON resource_issues (user_id);

-- ----------------------------------------------------------------------------
-- 9. Schema version guard (checked by Admin Panel)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS schema_version (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  version INTEGER NOT NULL,
  notes TEXT,
  applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

INSERT INTO schema_version (id, version, notes, applied_at)
VALUES (
  1,
  6,
  'Added flicky_student_prompts table/indexes for student AI prompt analytics plus user_id and admin reply/note columns on contributions, contact messages, and resource issues for Fliky user notifications',
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
)
ON CONFLICT (id) DO UPDATE SET
  version = MAX(schema_version.version, excluded.version),
  notes = excluded.notes,
  applied_at = excluded.applied_at;

-- ----------------------------------------------------------------------------
-- Optional periodic maintenance (run manually every 1–2 months to keep DB small;
-- hourly tables are only needed for rolling 24h / sub-day admin curves):
--
--   DELETE FROM resource_hourly_views WHERE hour < strftime('%Y-%m-%dT%H:00:00.000Z', 'now', '-30 days');
--   DELETE FROM resource_hourly_time  WHERE hour < strftime('%Y-%m-%dT%H:00:00.000Z', 'now', '-30 days');
--   DELETE FROM site_hourly_stats     WHERE hour < strftime('%Y-%m-%dT%H:00:00.000Z', 'now', '-30 days');
-- ----------------------------------------------------------------------------
