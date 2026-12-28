#!/usr/bin/env node
/**
 * Safe, idempotent analytics migration generator for moved/linearized Drive files.
 *
 * When PDFs are linearized into a mirrored Drive folder (via
 * scripts/drive-linearize/lambda_prep_pdf_linearizer.ipynb), every file receives
 * a new Google Drive ID — and re-linearized files also receive a new MD5 checksum
 * because qpdf rewrites the PDF bytes. Only server-copied already-linearized PDFs
 * keep the original MD5.
 *
 * This script generates SQL to merge historical analytics from old `file_id`s
 * into their new canonical `file_id`s across all 10 D1/SQLite tables:
 *   - resource_views, resource_daily_views, resource_hourly_views
 *   - resource_daily_time, resource_hourly_time
 *   - resource_ratings, resource_comments, resource_shares
 *   - resource_bookmarks, resource_issues
 *
 * Usage:
 *   # Option 1 (most accurate — covers BOTH copied & re-linearized files):
 *   node scripts/migrate-analytics-by-md5.mjs --report path/to/linearize_mirror_report.jsonl --out migrate.sql
 *
 *   # Option 2 (exact MD5 match between an old src/data backup and current src/data):
 *   node scripts/migrate-analytics-by-md5.mjs --old-catalog path/to/old-src-data --out migrate.sql
 *
 *   # Apply to Cloudflare D1 after reviewing the generated SQL:
 *   npx wrangler d1 execute lambda-prep-db --remote --file=migrate.sql
 */

import fs from "node:fs";
import path from "node:path";

function parseArgs(argv) {
  const args = { report: null, oldCatalog: null, dataDir: "src/data", out: null };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--report") args.report = argv[++i] ?? null;
    else if (a === "--old-catalog") args.oldCatalog = argv[++i] ?? null;
    else if (a === "--data-dir") args.dataDir = argv[++i] ?? "src/data";
    else if (a === "--out") args.out = argv[++i] ?? null;
  }
  return args;
}

function listJsonFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listJsonFiles(full));
    else if (
      entry.name.endsWith(".json") &&
      entry.name !== "manifest.json" &&
      entry.name !== "resource-counts.json"
    ) {
      out.push(full);
    }
  }
  return out;
}

function normalizeMd5(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().toLowerCase();
  return /^[a-f0-9]{32}$/.test(trimmed) ? trimmed : null;
}

function loadCatalogItems(dataDir) {
  const byId = new Map();
  const byMd5 = new Map();
  const walk = (node) => {
    if (Array.isArray(node)) {
      for (const x of node) walk(x);
      return;
    }
    if (!node || typeof node !== "object") return;
    if (node.type === "folder") {
      walk(node.children || []);
      return;
    }
    if (node.id && node.name) {
      const md5 = normalizeMd5(node.md5Checksum);
      byId.set(node.id, { id: node.id, name: node.name, md5 });
      if (md5 && !byMd5.has(md5)) byMd5.set(md5, { id: node.id, name: node.name, md5 });
      return;
    }
    for (const v of Object.values(node)) {
      if (v && typeof v === "object") walk(v);
    }
  };
  for (const file of listJsonFiles(dataDir)) {
    walk(JSON.parse(fs.readFileSync(file, "utf8")));
  }
  return { byId, byMd5 };
}

function sqlStr(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function buildMergeSqlForPair(oldId, newId, reason) {
  const o = sqlStr(oldId);
  const n = sqlStr(newId);
  return [
    `-- Merge ${oldId} -> ${newId} (${reason})`,
    `INSERT INTO resource_views (file_id, view_count, last_viewed_at)`,
    `  SELECT ${n}, view_count, last_viewed_at FROM resource_views WHERE file_id = ${o}`,
    `  ON CONFLICT (file_id) DO UPDATE SET`,
    `    view_count = resource_views.view_count + excluded.view_count,`,
    `    last_viewed_at = MAX(resource_views.last_viewed_at, excluded.last_viewed_at);`,
    `DELETE FROM resource_views WHERE file_id = ${o};`,
    ``,
    `INSERT INTO resource_daily_views (file_id, day, view_count, class_slug, subject, source, file_name)`,
    `  SELECT ${n}, day, view_count, class_slug, subject, source, file_name FROM resource_daily_views WHERE file_id = ${o}`,
    `  ON CONFLICT (file_id, day) DO UPDATE SET`,
    `    view_count = resource_daily_views.view_count + excluded.view_count,`,
    `    class_slug = COALESCE(resource_daily_views.class_slug, excluded.class_slug),`,
    `    subject = COALESCE(resource_daily_views.subject, excluded.subject),`,
    `    source = COALESCE(resource_daily_views.source, excluded.source),`,
    `    file_name = COALESCE(resource_daily_views.file_name, excluded.file_name);`,
    `DELETE FROM resource_daily_views WHERE file_id = ${o};`,
    ``,
    `INSERT INTO resource_hourly_views (file_id, hour, view_count)`,
    `  SELECT ${n}, hour, view_count FROM resource_hourly_views WHERE file_id = ${o}`,
    `  ON CONFLICT (file_id, hour) DO UPDATE SET`,
    `    view_count = resource_hourly_views.view_count + excluded.view_count;`,
    `DELETE FROM resource_hourly_views WHERE file_id = ${o};`,
    ``,
    `INSERT INTO resource_daily_time (file_id, day, active_ms, sessions, last_active_at, class_slug, subject, source, file_name)`,
    `  SELECT ${n}, day, active_ms, sessions, last_active_at, class_slug, subject, source, file_name FROM resource_daily_time WHERE file_id = ${o}`,
    `  ON CONFLICT (file_id, day) DO UPDATE SET`,
    `    active_ms = resource_daily_time.active_ms + excluded.active_ms,`,
    `    sessions = resource_daily_time.sessions + excluded.sessions,`,
    `    last_active_at = MAX(resource_daily_time.last_active_at, excluded.last_active_at),`,
    `    class_slug = COALESCE(resource_daily_time.class_slug, excluded.class_slug),`,
    `    subject = COALESCE(resource_daily_time.subject, excluded.subject),`,
    `    source = COALESCE(resource_daily_time.source, excluded.source),`,
    `    file_name = COALESCE(resource_daily_time.file_name, excluded.file_name);`,
    `DELETE FROM resource_daily_time WHERE file_id = ${o};`,
    ``,
    `INSERT INTO resource_hourly_time (file_id, hour, active_ms, sessions, last_active_at)`,
    `  SELECT ${n}, hour, active_ms, sessions, last_active_at FROM resource_hourly_time WHERE file_id = ${o}`,
    `  ON CONFLICT (file_id, hour) DO UPDATE SET`,
    `    active_ms = resource_hourly_time.active_ms + excluded.active_ms,`,
    `    sessions = resource_hourly_time.sessions + excluded.sessions,`,
    `    last_active_at = MAX(resource_hourly_time.last_active_at, excluded.last_active_at);`,
    `DELETE FROM resource_hourly_time WHERE file_id = ${o};`,
    ``,
    `INSERT INTO resource_shares (file_id, share_count, last_shared_at)`,
    `  SELECT ${n}, share_count, last_shared_at FROM resource_shares WHERE file_id = ${o}`,
    `  ON CONFLICT (file_id) DO UPDATE SET`,
    `    share_count = resource_shares.share_count + excluded.share_count,`,
    `    last_shared_at = MAX(resource_shares.last_shared_at, excluded.last_shared_at);`,
    `DELETE FROM resource_shares WHERE file_id = ${o};`,
    ``,
    `INSERT INTO resource_bookmarks (file_id, save_count, unsave_count, last_bookmarked_at)`,
    `  SELECT ${n}, save_count, unsave_count, last_bookmarked_at FROM resource_bookmarks WHERE file_id = ${o}`,
    `  ON CONFLICT (file_id) DO UPDATE SET`,
    `    save_count = resource_bookmarks.save_count + excluded.save_count,`,
    `    unsave_count = resource_bookmarks.unsave_count + excluded.unsave_count,`,
    `    last_bookmarked_at = MAX(resource_bookmarks.last_bookmarked_at, excluded.last_bookmarked_at);`,
    `DELETE FROM resource_bookmarks WHERE file_id = ${o};`,
    ``,
    `INSERT INTO resource_ratings (file_id, voter_id, rating, created_at, updated_at)`,
    `  SELECT ${n}, voter_id, rating, created_at, updated_at FROM resource_ratings WHERE file_id = ${o}`,
    `  ON CONFLICT (file_id, voter_id) DO UPDATE SET`,
    `    rating = CASE WHEN excluded.updated_at >= resource_ratings.updated_at THEN excluded.rating ELSE resource_ratings.rating END,`,
    `    updated_at = MAX(resource_ratings.updated_at, excluded.updated_at);`,
    `DELETE FROM resource_ratings WHERE file_id = ${o};`,
    ``,
    `UPDATE resource_comments SET file_id = ${n} WHERE file_id = ${o};`,
    `UPDATE resource_issues SET file_id = ${n} WHERE file_id = ${o};`,
    ``,
  ].join("\n");
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.report && !args.oldCatalog) {
    console.error("Provide --report <linearize_mirror_report.jsonl> and/or --old-catalog <old-src-data-dir>.");
    process.exit(1);
  }

  const current = loadCatalogItems(args.dataDir);
  const mappings = new Map(); // oldId -> { newId, reason }

  // 1) Exact mapping from the linearizer notebook JSONL report (covers BOTH copied & qpdf-linearized PDFs).
  if (args.report) {
    const lines = fs.readFileSync(args.report, "utf8").split(/\r?\n/);
    for (const line of lines) {
      if (!line.trim()) continue;
      let row;
      try {
        row = JSON.parse(line);
      } catch {
        continue;
      }
      const oldId = typeof row.id === "string" ? row.id.trim() : "";
      const newId = typeof row.new_id === "string" ? row.new_id.trim() : "";
      const md5 = normalizeMd5(row.md5Checksum);
      if (!oldId) continue;

      let resolvedNewId = newId && current.byId.has(newId) ? newId : "";
      let reason = `report:${row.status || "mapped"}`;
      if (!resolvedNewId && md5 && current.byMd5.has(md5)) {
        resolvedNewId = current.byMd5.get(md5).id;
        reason = `md5:${md5}`;
      }
      if (resolvedNewId && resolvedNewId !== oldId) {
        mappings.set(oldId, { newId: resolvedNewId, reason });
      }
    }
  }

  // 2) Exact MD5 match between an older src/data snapshot and the current catalog.
  if (args.oldCatalog) {
    const old = loadCatalogItems(args.oldCatalog);
    for (const [oldId, oldItem] of old.byId.entries()) {
      if (current.byId.has(oldId) || mappings.has(oldId)) continue;
      if (oldItem.md5 && current.byMd5.has(oldItem.md5)) {
        const target = current.byMd5.get(oldItem.md5);
        if (target.id !== oldId) {
          mappings.set(oldId, { newId: target.id, reason: `md5:${oldItem.md5}` });
        }
      }
    }
  }

  const sqlBlocks = [
    `-- Generated by scripts/migrate-analytics-by-md5.mjs`,
    `-- Verified mappings: ${mappings.size}`,
    `-- Review carefully, then apply with: npx wrangler d1 execute lambda-prep-db --remote --file=${args.out || "migrate.sql"}`,
    ``,
  ];
  for (const [oldId, { newId, reason }] of mappings.entries()) {
    sqlBlocks.push(buildMergeSqlForPair(oldId, newId, reason));
  }

  const output = sqlBlocks.join("\n");
  if (args.out) {
    fs.writeFileSync(args.out, output, "utf8");
    console.log(`Wrote ${mappings.size} verified file analytics merge(s) to ${args.out}`);
  } else {
    console.log(output);
    console.error(`Prepared ${mappings.size} verified file analytics merge(s). Pass --out migrate.sql to write to a file.`);
  }
}

main();
