import type { D1DatabaseLike } from './db';

// Per-isolate guard so PRAGMA checks run at most once per Worker instance.
let schemaCompatReady = false;
let schemaCompatInFlight: Promise<void> | null = null;

async function ensureColumn(
  db: D1DatabaseLike,
  table: string,
  column: string,
  definition: string,
): Promise<void> {
  const info = await db.prepare(`PRAGMA table_info(${table})`).all<{ name?: string }>();
  const cols = new Set(info.results.map((r) => String(r.name ?? '').toLowerCase()));
  if (!cols.has(column.toLowerCase())) {
    await db.prepare(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`).run();
  }
}

/**
 * Ensures Schema v6 tables and columns exist on an already-provisioned D1 DB
 * before manual migration, running once per Worker isolate with zero steady-state overhead.
 */
export async function ensureV6PromptAndInboxSchema(db: D1DatabaseLike): Promise<void> {
  if (schemaCompatReady) return;
  if (schemaCompatInFlight) {
    await schemaCompatInFlight;
    return;
  }

  schemaCompatInFlight = (async () => {
    try {
      const verRow = await db
        .prepare(`SELECT version FROM schema_version WHERE id = 1`)
        .first<{ version?: number }>();
      if (Number(verRow?.version ?? 0) >= 7) {
        schemaCompatReady = true;
        return;
      }
    } catch {
      // schema_version table might not exist yet on legacy v3/v4 databases; proceed with DDL.
    }

    try {
      await db
        .prepare(
          `CREATE TABLE IF NOT EXISTS flicky_student_prompts (
             id INTEGER PRIMARY KEY AUTOINCREMENT,
             user_id TEXT NOT NULL,
             prompt TEXT NOT NULL DEFAULT '',
             has_attachment INTEGER NOT NULL DEFAULT 0 CHECK (has_attachment IN (0, 1)),
             attachment_signal TEXT,
             responded INTEGER NOT NULL DEFAULT 1 CHECK (responded IN (0, 1)),
             http_status INTEGER,
             day TEXT NOT NULL,
             created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
           )`,
        )
        .run();
      await db
        .prepare(
          `CREATE INDEX IF NOT EXISTS flicky_student_prompts_created_idx
           ON flicky_student_prompts (created_at DESC)`,
        )
        .run();
      await db
        .prepare(
          `CREATE INDEX IF NOT EXISTS flicky_student_prompts_user_created_idx
           ON flicky_student_prompts (user_id, created_at DESC)`,
        )
        .run();

      await ensureColumn(db, 'flicky_student_prompts', 'responded', 'INTEGER NOT NULL DEFAULT 1');
      await ensureColumn(db, 'flicky_student_prompts', 'http_status', 'INTEGER');
      await ensureColumn(db, 'resource_contributions', 'user_id', 'TEXT');
      await ensureColumn(db, 'resource_contributions', 'review_note', 'TEXT');
      await ensureColumn(db, 'contact_messages', 'user_id', 'TEXT');
      await ensureColumn(db, 'contact_messages', 'admin_reply', 'TEXT');
      await ensureColumn(db, 'contact_messages', 'replied_at', 'TEXT');
      await ensureColumn(db, 'resource_issues', 'user_id', 'TEXT');
      await ensureColumn(db, 'resource_issues', 'admin_reply', 'TEXT');

      await db
        .prepare(`CREATE INDEX IF NOT EXISTS resource_contributions_user_id_idx ON resource_contributions (user_id)`)
        .run();
      await db
        .prepare(`CREATE INDEX IF NOT EXISTS contact_messages_user_id_idx ON contact_messages (user_id)`)
        .run();
      await db
        .prepare(`CREATE INDEX IF NOT EXISTS resource_issues_user_id_idx ON resource_issues (user_id)`)
        .run();

      await db
        .prepare(
          `CREATE TABLE IF NOT EXISTS student_streaks (
             user_id TEXT PRIMARY KEY,
             current_streak INTEGER NOT NULL DEFAULT 0,
             best_streak INTEGER NOT NULL DEFAULT 0,
             active_days INTEGER NOT NULL DEFAULT 0,
             last_active_day TEXT,
             updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
           )`,
        )
        .run();
      await db
        .prepare(
          `CREATE INDEX IF NOT EXISTS student_streaks_rank_idx
           ON student_streaks (current_streak DESC, best_streak DESC, active_days DESC)`,
        )
        .run();

      schemaCompatReady = true;
    } catch {
      // Non-fatal: individual queries handle missing table/column messages cleanly.
    } finally {
      schemaCompatInFlight = null;
    }
  })();

  await schemaCompatInFlight;
}
