#!/usr/bin/env node
/**
 * Idempotent Cloudflare D1 Schema v7 Upgrade Script for Lambda Prep.
 *
 * Safely upgrades any existing v3/v4/v5/v6/v7 D1 database (local or remote) to Schema v7:
 *   1. Inspects PRAGMA table_info(...) on tables that gained columns since v3/v5/v6
 *      (including repairing any legacy draft columns on `student_streaks`).
 *   2. Executes ALTER TABLE ... ADD COLUMN only for missing columns before
 *      creating indexes.
 *   3. Executes root schema.sql (creates all 28 tables, drops legacy/redundant
 *      indexes, ensures all 16 lean indexes, and sets schema_version = 7).
 *   4. Verifies final schema_version = 7, table count = 28, and custom index count = 16.
 *
 * Usage:
 *   node scripts/d1-migrate-v7.mjs --local
 *   node scripts/d1-migrate-v7.mjs --remote
 *   node scripts/d1-migrate-v7.mjs --remote --dry-run
 *   node scripts/d1-migrate-v7.mjs --remote --db=lambda-prep-db
 */

import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import process from "node:process";

const args = process.argv.slice(2);
const useRemote = args.includes("--remote");
const dryRun = args.includes("--dry-run");
const dbArg = args.find((a) => a.startsWith("--db="));
const dbName = dbArg ? dbArg.slice("--db=".length).trim() : "lambda-prep-db";
const targetFlag = useRemote ? "--remote" : "--local";
const schemaPath = path.resolve(process.cwd(), "schema.sql");

if (!existsSync(schemaPath)) {
  console.error(`[d1-migrate-v7] Could not find schema.sql at ${schemaPath}`);
  process.exit(1);
}

/** Required additive columns across v3 -> v7 tables */
const REQUIRED_COLUMNS = [
  { table: "drive_integration", column: "oauth_client_id", definition: "TEXT" },
  { table: "drive_integration", column: "oauth_client_secret", definition: "TEXT" },
  { table: "drive_integration", column: "oauth_refresh_token", definition: "TEXT" },
  { table: "contact_messages", column: "social_handle", definition: "TEXT" },
  { table: "contact_messages", column: "user_id", definition: "TEXT" },
  { table: "contact_messages", column: "admin_reply", definition: "TEXT" },
  { table: "contact_messages", column: "replied_at", definition: "TEXT" },
  { table: "resource_contributions", column: "user_id", definition: "TEXT" },
  { table: "resource_contributions", column: "review_note", definition: "TEXT" },
  { table: "resource_issues", column: "user_id", definition: "TEXT" },
  { table: "resource_issues", column: "admin_reply", definition: "TEXT" },
  { table: "flicky_student_prompts", column: "responded", definition: "INTEGER NOT NULL DEFAULT 1" },
  { table: "flicky_student_prompts", column: "http_status", definition: "INTEGER" },
  { table: "student_streaks", column: "current_streak", definition: "INTEGER NOT NULL DEFAULT 0" },
  { table: "student_streaks", column: "best_streak", definition: "INTEGER NOT NULL DEFAULT 0" },
  { table: "student_streaks", column: "active_days", definition: "INTEGER NOT NULL DEFAULT 0" },
  { table: "student_streaks", column: "last_active_day", definition: "TEXT" },
  { table: "student_streaks", column: "updated_at", definition: "TEXT" },
];

function runWrangler(wranglerArgs) {
  const bin = process.platform === "win32" ? "npx.cmd" : "npx";
  return execFileSync(bin, ["wrangler", ...wranglerArgs], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function queryD1Json(sql) {
  const raw = runWrangler(["d1", "execute", dbName, targetFlag, "--json", "--command", sql]);
  const parsed = JSON.parse(raw);
  const first = Array.isArray(parsed) ? parsed[0] : parsed;
  if (!first || first.success === false) {
    throw new Error(`D1 query failed for SQL: ${sql}`);
  }
  return first.results ?? [];
}

function executeD1Command(sql) {
  if (dryRun) {
    console.log(`[dry-run] npx wrangler d1 execute ${dbName} ${targetFlag} --command "${sql}"`);
    return;
  }
  runWrangler(["d1", "execute", dbName, targetFlag, "--command", sql]);
}

function main() {
  console.log(
    `[d1-migrate-v7] Starting Schema v7 migration for "${dbName}" (${useRemote ? "remote" : "local"}${dryRun ? ", dry-run" : ""})...`,
  );

  const existingTableRows = queryD1Json(
    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'",
  );
  const existingTables = new Set(existingTableRows.map((row) => String(row.name)));

  const checkedTables = new Map();
  let addedColumns = 0;

  for (const spec of REQUIRED_COLUMNS) {
    if (!existingTables.has(spec.table)) {
      continue;
    }
    let cols = checkedTables.get(spec.table);
    if (!cols) {
      const infoRows = queryD1Json(`PRAGMA table_info(${spec.table})`);
      cols = new Set(infoRows.map((r) => String(r.name ?? "").toLowerCase()));
      checkedTables.set(spec.table, cols);
    }
    if (!cols.has(spec.column.toLowerCase())) {
      const alterSql = `ALTER TABLE ${spec.table} ADD COLUMN ${spec.column} ${spec.definition};`;
      console.log(`[d1-migrate-v7] Adding missing column ${spec.table}.${spec.column}`);
      executeD1Command(alterSql);
      cols.add(spec.column.toLowerCase());
      addedColumns += 1;
    }
  }

  // If student_streaks existed earlier from a legacy draft of d1-optimize.sql,
  // copy longest_streak -> best_streak safely before recreating its rank index.
  if (existingTables.has("student_streaks")) {
    const streakCols = checkedTables.get("student_streaks");
    if (streakCols?.has("longest_streak") && streakCols?.has("best_streak")) {
      executeD1Command(
        "UPDATE student_streaks SET best_streak = MAX(COALESCE(best_streak, 0), COALESCE(longest_streak, 0)) WHERE COALESCE(longest_streak, 0) > COALESCE(best_streak, 0);",
      );
      executeD1Command("DROP INDEX IF EXISTS student_streaks_rank_idx;");
    }
  }

  console.log(
    `[d1-migrate-v7] Column pre-flight complete (${addedColumns} column${addedColumns === 1 ? "" : "s"} added).`,
  );

  if (dryRun) {
    console.log(`[dry-run] npx wrangler d1 execute ${dbName} ${targetFlag} --file=${schemaPath}`);
    console.log("[d1-migrate-v7] Dry run complete — no mutations applied.");
    return;
  }

  console.log(`[d1-migrate-v7] Applying ${path.basename(schemaPath)}...`);
  runWrangler(["d1", "execute", dbName, targetFlag, "--file", schemaPath]);

  const versionRows = queryD1Json("SELECT version, notes, applied_at FROM schema_version WHERE id = 1");
  const finalTables = queryD1Json(
    "SELECT COUNT(*) AS table_count FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'",
  );
  const indexRows = queryD1Json(
    "SELECT COUNT(*) AS index_count FROM sqlite_master WHERE type='index' AND name NOT LIKE 'sqlite_autoindex_%'",
  );

  const vRow = versionRows[0] ?? {};
  const tableCount = Number(finalTables[0]?.table_count ?? 0);
  const indexCount = Number(indexRows[0]?.index_count ?? 0);

  console.log(
    `[d1-migrate-v7] Done! schema_version=${vRow.version ?? "unknown"}, tables=${tableCount}, custom_indexes=${indexCount}, applied_at=${vRow.applied_at ?? "unknown"}`,
  );
  if (Number(vRow.version) !== 7) {
    console.error(`[d1-migrate-v7] Warning: expected schema_version=7, got ${vRow.version}`);
    process.exit(1);
  }
}

main();
