# AGENTS.md — Engineering Guide for Lambda Prep

This file provides repository conventions, architecture boundaries, verification commands, and safety guardrails for contributors and coding agents working in **Lambda Prep**.

## 1. Repository Overview

- **Stack**: TanStack Start + TanStack Router + React 19 + TypeScript + Tailwind CSS 4 + Vite 8 + Nitro (`cloudflare-pages` / `cloudflare-module`).
- **Database**: Cloudflare D1 (SQLite) bound as `env.DB` (`lambda-prep-db`, configured in `wrangler.toml`), accessed per request via `AsyncLocalStorage` in `src/lib/db.ts`.
- **Canonical Origin**: `https://lambda-prep.pages.dev` (`SITE_URL` in `src/lib/lambda-prep.ts`).
- **Timezone**: Always format user-facing dates, chart axes, tooltips, and daily rollups in **IST (`Asia/Kolkata`)** via `src/lib/time-labels.ts` and `todayIST()` / `daysAgoIST()` in `src/lib/db.ts`. Hourly rollups (`site_hourly_stats`, `resource_hourly_views`, `resource_hourly_time`) use **UTC ISO** (`hourBucketIso()`).

## 2. Key Directories

| Path | Responsibility |
| :--- | :--- |
| `src/server.ts` | SSR entry, `runWithDbEnv`, short redirects (`/drive`, `/github`), raw HTTP APIs (`/api/resources/download`, `/api/files`, `/api/admin/sync-download`, `/api/analytics/beacon`, `/api/analytics/resource-time`), security headers & CSP |
| `src/routes/` | File-based TanStack Router pages (`index`, `classes.$classId`, `classes.$classId.$subjectSlug`, `resources`, `bookmarks`, `offline`, `timetables`, `timetables.$examSlug`, `flicky-talkie`, `contribute`, `admin`, `sitemap[.]xml`) |
| `src/components/lambda-prep/` | Shared UI shell, PDF reader, ink layer, scratchpad, PiP mini player, Fliky dynamic island, Flicky-Talkie AI panel, New Year 2027 popup, onboarding tour, spotlight hover layer, timetable popups, resource hover preview |
| `src/components/lambda-prep/admin-analytics/` | Passcode-gated Admin Overview, Deep Analytics, Class × Subject matrix, Flicky Prompts Analytics, Admin Flicky AI Copilot, Command Palette, live D1 usage panel, and 3-section Google Drive Sync / Cross-Sync panel |
| `src/lib/` | Pure logic helpers + `*-server.ts` server functions (keep `node:async_hooks` / D1 imports strictly inside server-only modules!) |
| `src/data/` | Generated JSON catalogues, manifests, per-subject search shards, and `resource-counts.json` |
| `scripts/` | Drive crawler (`drive-crawl/`), transform/split/count scripts, `d1-migrate-v6.mjs`, `migrate-v5-to-v6.sql`, `d1-optimize.sql`, `push-wiki.sh` |
| `schema.sql` | Complete idempotent D1 DDL (currently **schema v6**, 27 tables, 15 lean indexes) |
| `wiki/` | Versioned source for the GitHub wiki (synced via `scripts/push-wiki.sh`) |

## 3. Core Guardrails (Do Not Break)

1. **Cloudflare D1 Quota Discipline**:
   - Free tier ceiling: **100,000 `rows_written`/day**, **5,000,000 `rows_read`/day** (resets `00:00 UTC`).
   - Do **not** add secondary indexes on high-write rollup tables (`page_daily_engagement`, `site_daily_dimensions`, `resource_hourly_time`, `resource_daily_time`, `resource_hourly_views`, `search_daily_terms`).
   - Do **not** overwrite immutable metadata columns (`class_slug`, `subject`, `source`, `file_name`, `section`) inside `ON CONFLICT DO UPDATE` clauses.
   - Never persist `getAdminD1Usage` results back into D1 — keep them in Worker memory cache only.
   - Always chunk `IN (?, ...)` queries with `chunkArray()` (D1 max 100 bound params; use chunks of 90).
   - Keep `EXPECTED_SCHEMA_VERSION` in `src/lib/schema-version.ts` synced with `schema.sql` and `scripts/d1-optimize.sql`.
2. **Database-First Integration Credentials**:
   - Production Cloudflare credentials (`account_id`, `rum_api_token`, `rum_site_tag`) live in D1 (`cloudflare_integration`, `id = 1`) and **must** take precedence over env var fallbacks in server functions (`admin-d1-usage-server.ts`, `cloudflare-integration-server.ts`).
   - Google Drive credentials live in D1 (`drive_integration`, `id = 1`); cache briefly in Worker memory (5 min TTL).
   - External GitHub Actions scripts (`scripts/drive-crawl/d1-config.mjs`) necessarily bootstrap via `CLOUDFLARE_D1_API_TOKEN` because they run outside Cloudflare Pages.
   - Never commit, log, or expose secrets/tokens.
3. **SSR & Bundle Safety**:
   - Never mix raw Worker handlers (importing `node:async_hooks` / D1) into modules imported by client routes.
   - Validate all public writes with server-side `isKnownFileId()` / `resolveFileMetadata()`, parameterized queries, and `RateLimiter`.
4. **UI, Mascot & Accessibility**:
   - The mascot name is **Fliky**.
   - Avoid `window.alert`, `window.confirm`, `window.open`, nested `<button>` elements, and raw `<input type="color">`.
   - Maintain WCAG AA+ contrast in **both light and dark themes** (never assume `text-white` is readable on dark-mode pastel tokens like `--amber-ink` / `--rose-ink`).
   - Keep Fliky's tab panels (`Exam`, `Focus`, `New`) locked to identical height so tab controls never jump vertically.
   - Always parse CISCE exam times via `parseTimetableStartTime`, `parseExamStartEpochMs`, and `parseExamDurationMinutes` in `src/lib/timetables.ts` (CISCE uses dotted `a.m.` / `p.m.` strings).
5. **Timetable PDF Poster Font Quirk**:
   - `MondayFeelings.ttf` has blank outlines for digits and punctuation. Always render poster text through the mixed-run helper in `src/lib/timetable-pdf-export.ts` (letters in `Monday Feelings`, digits/punctuation in bold rounded `DM Sans`).
6. **Offline Storage Semantics**:
   - Saved PDFs (`offline-pdfs-v1`): **30-day TTL**, full files only.
   - Recently studied PDFs (`pdf-chunks-v1` / recent list): **7-day TTL**, show only fully cached files (never partial range chunks).

## 4. Verification Commands

```bash
npm run dev            # Local Vite dev server on http://localhost:3000
npm test               # Run full Vitest suite (81 test files, 500 tests)
npm run lint           # ESLint correctness checks
npm run build:pages    # Full Cloudflare Pages build (dist/)
```

Schema migrations (run manually by maintainer against remote D1):

```bash
# Existing database upgrade to v6 (PRAGMA column check + ALTER TABLE + schema.sql):
node scripts/d1-migrate-v6.mjs --remote

# Fresh database bootstrap:
npx wrangler d1 execute lambda-prep-db --remote --file=schema.sql

# Incremental index optimization + flicky_student_prompts table only:
npx wrangler d1 execute lambda-prep-db --remote --file=scripts/d1-optimize.sql
```

Inspect live D1 usage anytime:

```bash
npx wrangler d1 insights lambda-prep-db --time-period=24h --sort-by=writes --limit=20 --json
npx wrangler d1 insights lambda-prep-db --time-period=24h --sort-by=reads --limit=20 --json
```
