-- ============================================================================
-- Lambda Prep D1 Schema v5 -> v6 Migration SQL Reference
--
-- IMPORTANT: SQLite does not support `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`.
-- For existing remote or local D1 databases (which may already have some v6
-- columns auto-created at runtime by ensureV6PromptAndInboxSchema), run the
-- idempotent Node helper instead:
--
--   node scripts/d1-migrate-v6.mjs --remote
--   node scripts/d1-migrate-v6.mjs --local
--
-- That script inspects PRAGMA table_info(...) for each table, applies ONLY the
-- missing ALTER TABLE statements, then executes schema.sql (27 tables, 15 lean
-- indexes, schema_version = 6) and verifies the final version.
--
-- If you are upgrading a strictly clean v5 database manually via wrangler:
--   npx wrangler d1 execute lambda-prep-db --remote --file=scripts/migrate-v5-to-v6.sql
--   npx wrangler d1 execute lambda-prep-db --remote --file=schema.sql
-- ============================================================================

-- 1. Extend contributions, contact messages, and issue reports for Fliky inbox
ALTER TABLE resource_contributions ADD COLUMN user_id TEXT;
ALTER TABLE resource_contributions ADD COLUMN review_note TEXT;

ALTER TABLE contact_messages ADD COLUMN user_id TEXT;
ALTER TABLE contact_messages ADD COLUMN admin_reply TEXT;
ALTER TABLE contact_messages ADD COLUMN replied_at TEXT;

ALTER TABLE resource_issues ADD COLUMN user_id TEXT;
ALTER TABLE resource_issues ADD COLUMN admin_reply TEXT;

-- 2. Create Fliky Talkie student prompt telemetry table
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

-- 3. Add lean v6 lookup indexes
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

-- 4. Bump schema_version to 6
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
