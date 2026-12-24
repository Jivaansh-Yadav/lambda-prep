-- ============================================================================
-- Cloudflare D1 (SQLite) Schema for lambda-prep
-- Mirrors your exact Neon Postgres DDL (all tables, constraints, and indexes)
-- Apply with:
--   npx wrangler d1 execute lambda-prep-db --remote --file=schema.sql
-- ============================================================================

-- 1. Content counters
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
  reviewed_at TEXT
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
  social_handle TEXT
);

-- 2. Attribution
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

-- 3. Integrations (single row each; id = 1 replaces Postgres id = true)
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

-- 4. Admin analytics caches
-- Note: Postgres regex CHECK on `range` is omitted in SQLite; validate in server code.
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

-- 5. Indexes (all 8 from Neon)
CREATE INDEX IF NOT EXISTS campaign_visits_created_at_idx
  ON campaign_visits (created_at DESC);

CREATE INDEX IF NOT EXISTS campaign_visits_source_idx
  ON campaign_visits (source, created_at DESC);

CREATE INDEX IF NOT EXISTS outbound_clicks_created_at_idx
  ON outbound_clicks (created_at DESC);

CREATE INDEX IF NOT EXISTS outbound_clicks_destination_idx
  ON outbound_clicks (destination, entry, created_at DESC);

CREATE INDEX IF NOT EXISTS resource_comments_file_created_idx
  ON resource_comments (file_id, created_at DESC);

CREATE INDEX IF NOT EXISTS resource_contributions_status_idx
  ON resource_contributions (status, created_at DESC);

CREATE INDEX IF NOT EXISTS resource_daily_views_day_class_idx
  ON resource_daily_views (day, class_slug, view_count DESC);

CREATE INDEX IF NOT EXISTS resource_hourly_views_hour_idx
  ON resource_hourly_views (hour, view_count DESC);

CREATE INDEX IF NOT EXISTS resource_daily_time_day_active_idx
  ON resource_daily_time (day, active_ms DESC);

CREATE INDEX IF NOT EXISTS resource_hourly_time_hour_idx
  ON resource_hourly_time (hour, active_ms DESC);

CREATE INDEX IF NOT EXISTS resource_ratings_file_id_idx
  ON resource_ratings (file_id);

-- 6. Site-wide engagement daily rollups (send-on-leave beacon, kept indefinitely)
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

CREATE INDEX IF NOT EXISTS page_daily_engagement_day_views_idx
  ON page_daily_engagement (day, page_views DESC);

CREATE INDEX IF NOT EXISTS page_daily_engagement_day_active_idx
  ON page_daily_engagement (day, active_ms DESC);

CREATE INDEX IF NOT EXISTS site_daily_dimensions_day_type_views_idx
  ON site_daily_dimensions (day, dim_type, views DESC);

CREATE INDEX IF NOT EXISTS search_daily_terms_day_searches_idx
  ON search_daily_terms (day, searches DESC);

-- 7. Site-wide hourly engagement rollups (real hourly curves for 24h / sub-day views)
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

-- 8. Student-reported resource issues (separate table from contact messages)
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
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS resource_issues_status_created_idx
  ON resource_issues (status, created_at DESC);

CREATE INDEX IF NOT EXISTS resource_issues_file_id_idx
  ON resource_issues (file_id);

-- 9. Aggregate bookmark analytics (privacy-safe counters — no personal lists stored)
CREATE TABLE IF NOT EXISTS resource_bookmarks (
  file_id TEXT PRIMARY KEY,
  save_count INTEGER NOT NULL DEFAULT 0,
  unsave_count INTEGER NOT NULL DEFAULT 0,
  last_bookmarked_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS resource_bookmarks_save_count_idx
  ON resource_bookmarks (save_count DESC);

CREATE TABLE IF NOT EXISTS bookmark_daily_stats (
  day TEXT PRIMARY KEY, -- 'YYYY-MM-DD' in IST
  saves INTEGER NOT NULL DEFAULT 0,
  unsaves INTEGER NOT NULL DEFAULT 0,
  labels_created INTEGER NOT NULL DEFAULT 0,
  share_links_created INTEGER NOT NULL DEFAULT 0,
  imports INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- 10. Schema version guard so the Admin Panel warns when a deployment expects a migration
CREATE TABLE IF NOT EXISTS schema_version (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  version INTEGER NOT NULL,
  notes TEXT,
  applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

INSERT INTO schema_version (id, version, notes, applied_at)
VALUES (1, 3, 'Added resource_bookmarks and bookmark_daily_stats for aggregate bookmark analytics', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
ON CONFLICT (id) DO UPDATE SET
  version = MAX(schema_version.version, excluded.version),
  notes = excluded.notes,
  applied_at = excluded.applied_at;
