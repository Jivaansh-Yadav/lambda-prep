# Database

Lambda Prep uses **Cloudflare D1 (SQLite)** bound as `env.DB` (`lambda-prep-db`, configured in `wrangler.toml`). Because TanStack Start server functions do not receive Cloudflare's `env` directly, `src/server.ts` wraps every request in `runWithDbEnv(env, ...)` using Node's `AsyncLocalStorage` (`src/lib/db.ts`).

```ts
const db = getDb(); // Returns D1Database binding or null when unconfigured
if (!db) return { configured: false, reason: "Database isn't configured." };
```

That single `null` check powers degraded mode: **the catalogue, search, bookmarks, and timetables continue to work smoothly when D1 is absent**, while server counters and `/admin` report `"not configured"` instead of crashing.

## Applying & versioning the schema

The complete schema lives in **`schema.sql`** (currently **schema version 3**, idempotent via `CREATE TABLE IF NOT EXISTS` and `ON CONFLICT`):

```bash
npx wrangler d1 execute lambda-prep-db --remote --file=schema.sql
```

A `schema_version` table (`id = 1`, `version`, `notes`, `applied_at`) works with `src/lib/schema-version.ts` and `src/lib/schema-version-server.ts` so the Admin Panel immediately warns when a deployment expects a newer schema version or missing table.

| Schema Version | Highlights |
| :---: | :--- |
| `v1` | Base content counters, attribution, integrations, caches, and daily engagement rollups |
| `v2` | Added `site_hourly_stats`, `resource_issues`, and `schema_version` guard |
| `v3` | Added `resource_bookmarks` and `bookmark_daily_stats` for aggregate bookmark analytics |

## All tables (26)

### 1. Content counters & inbox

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
| `resource_contributions` | `contribute-server.ts` | Student-submitted notes/papers (`pending` / `approved` / `rejected`) |
| `contact_messages` | `contact-server.ts` | Footer contact messages with status and optional social handle |
| `resource_issues` | `resource-issues-server.ts` | Student-flagged file reports (`broken_link`, `wrong_paper`, `typo`, `missing_pages`, `other`) shown in Admin **Reports** |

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
