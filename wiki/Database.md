# Database

Lambda Prep uses **Cloudflare D1 (SQLite)** bound as `env.DB` (`lambda-prep-db`, configured in `wrangler.toml`). Because TanStack Start server functions do not receive Cloudflare's `env` directly, `src/server.ts` wraps every request in `runWithDbEnv(env, ...)` using Node's `AsyncLocalStorage` (`src/lib/db.ts`).

```ts
const db = getDb(); // Returns D1Database binding or null when unconfigured
if (!db) return { configured: false, reason: "Database isn't configured." };
```

That single `null` check powers degraded mode: **the catalogue, search, bookmarks, and timetables continue to work smoothly when D1 is absent**, while server counters and `/admin` report `"not configured"` instead of crashing.

## Applying & versioning the schema

The complete schema lives in **`schema.sql`** (currently **schema version 6**, **27 tables**, **15 lean indexes**, idempotent on fresh DBs via `CREATE TABLE IF NOT EXISTS`, `DROP INDEX IF EXISTS`, and `ON CONFLICT`):

```bash
# Existing database upgrade (safely checks PRAGMA table_info & adds columns before indexing):
node scripts/d1-migrate-v6.mjs --remote

# Fresh database bootstrap:
npx wrangler d1 execute lambda-prep-db --remote --file=schema.sql
```

A `schema_version` table (`id = 1`, `version`, `notes`, `applied_at`) works with `src/lib/schema-version.ts` and `src/lib/schema-version-server.ts` so the Admin Panel immediately warns when a deployment expects a newer schema version or missing table. High-write v6 endpoints (`flicky_student_prompts` and personal notification inbox reads) also guard against pre-migration remote databases once per Worker isolate via `ensureV6PromptAndInboxSchema()` (`src/lib/schema-compat-server.ts`).

| Schema Version | Highlights |
| :---: | :--- |
| `v1` | Base content counters, attribution, integrations, caches, and daily engagement rollups |
| `v2` | Added `site_hourly_stats`, `resource_issues`, and `schema_version` guard |
| `v3` | Added `resource_bookmarks` and `bookmark_daily_stats` for aggregate bookmark analytics |
| `v4` | Dropped 9 redundant secondary indexes and replaced inverted `(day, class_slug)` trending index |
| `v5` | Embedded index cleanup directly in `schema.sql`, added `(class_slug, subject, day)` trending index (fixes **1.98M reads/day**), replaced `outbound_clicks` index with `(destination, created_at DESC, entry)`, and documented 30-day hourly retention pruning |
| `v6` | Added `flicky_student_prompts` (plus 2 indexes) for per-user Flicky-Talkie prompt analytics, plus `user_id` and admin response columns (`review_note`, `admin_reply`, `replied_at`) + 3 `user_id` indexes on `resource_contributions`, `contact_messages`, and `resource_issues` for Fliky personal inbox notifications |

## All tables (27)

### 1. Content counters, AI prompts & inbox

| Table | Written by | Purpose |
| :--- | :--- | :--- |
| `resource_ratings` | `ratings-server.ts` | Per `(file_id, voter_id)` 1–5 rating (random local `voter_id`) |
| `resource_views` | `views-server.ts` | Lifetime view counter + `last_viewed_at` ISO timestamp |
| `resource_daily_views` | `views-server.ts` | Views bucketed per `(file_id, day)` in IST (`todayIST()`) |
| `resource_hourly_views` | `views-server.ts` | Views bucketed per `(file_id, hour)` in UTC ISO for rolling 24h / sub-day views |
| `resource_daily_time` | `engagement-server.ts` | Active reading `active_ms` and `sessions` per `(file_id, day)` in IST |
| `resource_hourly_time` | `engagement-server.ts` | Active reading time per `(file_id, hour)` in UTC ISO |
| `resource_shares` | `shares-server.ts` | Share counter + `last_shared_at` per file |
| `resource_comments` | `comments-server.ts` | Public comments (1–2,000 chars) on files |
| `resource_contributions` | `contribute-server.ts` | Student-submitted notes/papers (`pending` / `approved` / `rejected`), `user_id`, and `review_note` |
| `contact_messages` | `contact-server.ts` | Footer contact messages with status, optional social handle, `user_id`, `admin_reply`, and `replied_at` |
| `resource_issues` | `resource-issues-server.ts` | Student-flagged file reports (`broken_link`, `wrong_paper`, `typo`, `missing_pages`, `other`), `user_id`, and `admin_reply` |
| `flicky_student_prompts` | `ai-chat-server.ts` | Per-user (`user_id`) Flicky-Talkie prompt logs, `has_attachment`, `attachment_signal` text only (never file bytes/contents), IST `day`, and UTC `created_at` |

### 2. Aggregate bookmark analytics

Privacy-safe counters only — **no personal bookmark lists or user IDs are stored on the server**:

| Table | Written by | Purpose |
| :--- | :--- | :--- |
| `resource_bookmarks` | `bookmarks-server.ts` | Per-file `save_count`, `unsave_count`, `last_bookmarked_at` |
| `bookmark_daily_stats` | `bookmarks-server.ts` | Daily IST rollup of `saves`, `unsaves`, `labels_created`, `share_links_created`, and `imports` |

### 3. Engagement & site rollups

| Table | Written by | Purpose |
| :--- | :--- | :--- |
| `site_daily_stats` | `engagement-server.ts` | Daily IST site totals (views, sessions, bounces, `active_ms`, scroll depth, actions) |
| `site_hourly_stats` | `engagement-server.ts` | Hourly UTC rollups enabling real hourly curves for `24h` and sub-day ranges (`30m`–`12h`) |
| `page_daily_engagement` | `engagement-server.ts` | Per `(day, path)` engagement metrics & section |
| `site_daily_dimensions` | `engagement-server.ts` | Per `(day, dim_type, dim_value)` for `device`, `country`, `referrer`, `section` |
| `search_daily_terms` | `engagement-server.ts` | Daily IST search query counts |

### 4. Attribution

| Table | Written by | Purpose |
| :--- | :--- | :--- |
| `campaign_visits` | `campaign-server.ts` | Landing UTM / `?ref=` sessions (once per session per tag set) |
| `outbound_clicks` | `outbound-server.ts` | Sessions sent to Doxxmarks (`entry`, `board`, `class_slug`, `subject`, `country`) |

### 5. Integrations & analytics caches

| Table | Purpose |
| :--- | :--- |
| `drive_integration` (`id = 1`) | Google Drive `service_account_json`, `folder_id`, optional OAuth credentials (also read by GitHub Actions) |
| `github_integration` (`id = 1`) | `pat`, `owner`, `repo`, `workflow_file`, `ref` for dispatching/tracking dataset runs |
| `cloudflare_integration` (`id = 1`) | `account_id`, `rum_api_token`, `rum_site_tag` for Edge & RUM analytics |
| `cloudflare_analytics_cache` | Range-keyed Edge GraphQL cache (validated via `isValidCacheRange()`) |
| `cloudflare_rum_cache` | Range-keyed Web Analytics (RUM) cache |

### 6. Schema versioning

| Table | Written by | Purpose |
| :--- | :--- | :--- |
| `schema_version` (`id = 1`) | `schema.sql` | Records applied schema version, notes, and timestamp for the Admin Panel guard |

## D1 helpers & write-limit discipline

- **Bound-parameter chunking**: Cloudflare D1 limits statements to 100 bound parameters; `chunkArray()` in `src/lib/db.ts` splits `IN (?, ...)` lookups into safe batches of 90.
- **Time bucketing**: `todayIST()` / `daysAgoIST()` bucket daily tables in `Asia/Kolkata`; `hourBucketIso()` buckets rolling sub-day/24h tables by UTC hour.
- **Smart backoff checkpoints**: The engagement tracker (`src/lib/engagement-tracker.ts`) sends deltas + send-on-leave beacons plus lightweight visible/active checkpoints (`15s → 45s → 60s → 120s`), keeping writes comfortably inside D1's free 100k/day tier while preventing lost mobile sessions.
- **Public write protection**: Every public server function validates inputs, checks `isKnownFileId()` where applicable, uses parameterized queries, and enforces per-IP rate limits (`RateLimiter`).


---

## Schema v4 — D1 Write/Read Optimization (Dec 2026)

Apply cleanly with:

```bash
npx wrangler d1 execute lambda-prep-db --remote --file=scripts/d1-optimize.sql
```

### What changed
1. **Dropped 9 redundant secondary indexes** whose columns are already covered by primary keys or small bounded table scans:
   - `resource_ratings_file_id_idx`
   - `page_daily_engagement_day_views_idx`
   - `page_daily_engagement_day_active_idx`
   - `site_daily_dimensions_day_type_views_idx`
   - `search_daily_terms_day_searches_idx`
   - `resource_daily_time_day_active_idx`
   - `resource_hourly_time_hour_idx`
   - `resource_hourly_views_hour_idx`
   - `resource_bookmarks_save_count_idx`
2. **Replaced `resource_daily_views_day_class_idx (day, class_slug, view_count DESC)`** with `resource_daily_views_class_day_idx (class_slug, day)` so `getTrendingFiles` jumps straight to the requested class and 7-day range instead of scanning all classes (fixed 1.2M rows read across 530 queries).
3. **Eliminated metadata column churn** in `resource_daily_views` `ON CONFLICT DO UPDATE` so incrementing `view_count` no longer rewrites `(class_slug, day)`.
4. **Client & server write reductions** (these *do* intentionally tighten analytics numbers):
   - Per-tab `sessionStorage` view deduplication (`lp.viewed:<fileId>`) — eliminates repeat-click/refresh inflation.
   - `isBotUserAgent()` guard on `recordResourceView` — returns stored count read-only to crawlers.
   - 2-minute idle pause on `startResourceTimeSession` — stops abandoned open PDF tabs from writing fake reading time.
   - Lightweight time-only engagement flushes (`isLightweightCheckpoint = !shouldSendView && !hasActions`) and extended backoff (`90s → 240s → 300s`).

---

## Schema v5 — Live D1 Insights Audit & Fixes (Dec 2026)

Full query-by-query breakdown: **[D1 Optimization Report](D1-Optimization-Report)**.

- **All 26 tables kept** (verified actively queried across `src/` — zero dead tables).
- **10 lean indexes retained** (11 legacy/suboptimal indexes explicitly dropped by both `schema.sql` and `scripts/d1-optimize.sql`):
  - Added `resource_daily_views_class_subject_day_idx (class_slug, subject, day)` alongside `(class_slug, day)` — fixes **1,977,892 rows read/24h** in subject-level trending without extra write cost on view-count updates.
  - Replaced `outbound_clicks_destination_idx` with `outbound_clicks_destination_created_idx (destination, created_at DESC, entry)` — fixes `0.013` efficiency on Doxxmarks reports with zero extra writes.
- **Database-first Cloudflare token**: `admin-d1-usage-server.ts` prefers `cloudflare_integration` in D1 over env var fallbacks, and both `cloudflare-integration-server.ts` and `drive-integration-server.ts` cache credentials for **5 minutes** in Worker memory.
- **Additional read/write reductions**: 120s bounded cache on `getTrendingFiles`, 60s invalidated cache on `getResourceRatingsIndex`, removed `COALESCE` metadata churn in `resource_daily_time` & `page_daily_engagement`, and extended active-session checkpoint backoff (`[90s, 240s, 300s]` / `[120s, 300s]`).

---

## Schema v6 — Student Prompt Telemetry & Fliky Inbox Notifications

- **All 27 tables verified active** across `src/`, with **15 lean indexes** (`flicky_student_prompts_created_idx`, `flicky_student_prompts_user_created_idx`, `resource_contributions_user_id_idx`, `contact_messages_user_id_idx`, `resource_issues_user_id_idx` added on low-write prompt/inbox tables only).
- **Safe Existing-DB Migration**: Because SQLite does not support `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`, upgrading a v5 D1 database directly should run:
  ```bash
  node scripts/d1-migrate-v6.mjs --remote
  ```
  (Also available as SQL reference in `scripts/migrate-v5-to-v6.sql`.)

