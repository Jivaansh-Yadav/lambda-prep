# D1 Optimization Report & Audit (Schema v5 → v6)

This page documents the live 24-hour Cloudflare D1 insights audit (`npx wrangler d1 insights lambda-prep-db --time-period=24h`), every bottleneck eliminated in **Schema v5**, and the low-write student telemetry & personal inbox indexes added in **Schema v6**.

## 1. Snapshot from Live 24h Logs

In the captured 24-hour window (`top 20` queries by writes and reads):

- **Total rows written (top 20)**: **72,727 / 100,000** free-tier daily cap (**72.7%**)
- **Total rows read (top 20)**: **2,135,999 / 5,000,000** free-tier daily cap (**42.7%**)

### Top Read Offenders

| Query / Table | Runs | Avg Rows Read | Total Rows Read | Efficiency | Root Cause | Fix (v5) |
| :--- | ---: | ---: | ---: | ---: | :--- | :--- |
| `resource_daily_views` (subject trending) | 850 | **2,326** | **1,977,892** (92.6%) | `0.094` | Missing `(class_slug, subject, day)` index on remote D1 | Added composite index + **120s** Worker cache in `getTrendingFiles` |
| `resource_ratings GROUP BY file_id` | 429 | 152 | **65,210** | `0.382` | Repeated full aggregation on every page load | Added **60s** Worker cache in `getResourceRatingsIndex` (invalidated on vote) |
| `resource_hourly_views` (admin 24h top) | 10 | 1,836 | 18,360 | `0.202` | `hour` index dropped intentionally in v4 | **Keep dropped** — saves ~824+ writes/day for 10 admin reads |
| `outbound_clicks` (Doxxmarks report) | 8 | 945 | 7,560 | `0.014` | Index order `(destination, entry, created_at)` skipped range filter | Replaced with `(destination, created_at DESC, entry)` (zero extra writes) |
| `resource_hourly_views` (SUM views) | 5 | 733 | 3,665 | `0.001` | `hour` index dropped intentionally in v4 | **Keep dropped** — negligible admin read cost |
| `drive_integration` (`id = 1`) | 1,309 | 1 | 1,309 | `1.000` | Short 30s isolate TTL during PDF streaming | Increased isolate cache TTL to **5 minutes** (~90% fewer reads) |

### Top Write Offenders (Proof Remote D1 Still Ran v3 Indexes)

| Table | Runs | Avg Writes/Run | Total Rows Written | Why It Was Inflated | Savings After Applying v5 |
| :--- | ---: | ---: | ---: | :--- | ---: |
| `page_daily_engagement` | 4,034 | **3.01** | **12,138** | 1 row + 2 legacy v3 indexes (`day_views`, `day_active`) | **~8,068 writes/day** |
| `resource_hourly_time` | 4,546 | **2.18** | **9,903** | 1 row + 1 legacy v3 index (`hour_idx`) | **~4,546 writes/day** |
| `resource_daily_time` | 4,299 | **2.09** | **8,970** | 1 row + 1 legacy v3 index + 4 `COALESCE` overwrites | **~4,299+ writes/day** |
| `site_daily_dimensions` | 11,714 | **2.00** | **23,447** | 1 row + 1 legacy v3 index (`day_type_views`) | **~11,714 writes/day** |
| `resource_daily_views` | 1,042 | **2.39** | **2,490** | Old inverted index + stale Worker running `COALESCE` updates | **~1,000+ writes/day** |
| `resource_hourly_views` | 824 | **2.80** | **2,310** | 1 row + 1 legacy v3 index (`hour_idx`) | **~824 writes/day** |

> **Key discovery**: The live remote D1 database was still carrying **v3's 9 redundant secondary indexes** AND the old `resource_daily_views` `ON CONFLICT ... COALESCE(...)` query. Applying `schema.sql` (v5) and deploying the latest Worker removes **~30,000+ wasted writes/day** immediately, and extending active-session checkpoint backoff cuts remaining checkpoint traffic another **~35–45%**.

## 2. Tables Kept vs. Removed

Every table in `schema.sql` (**26 core tables** in v5, plus **`flicky_student_prompts`** in **Schema v6 = 27 active tables**) was audited against `src/`:

- **0 unused tables** — all 27 tables are actively referenced in production code (`cloudflare_analytics_cache` and `cloudflare_rum_cache` by `admin-server.ts`; `bookmark_daily_stats` and `resource_bookmarks` by `bookmarks-server.ts`; `flicky_student_prompts` by `ai-chat-server.ts` / `admin-flicky-prompts-server.ts`).
- **11 legacy/suboptimal indexes dropped** (9 redundant secondary indexes + `resource_daily_views_day_class_idx` + `outbound_clicks_destination_idx`).
- **15 lean, high-ROI indexes kept** in `schema.sql` v6 (zero secondary indexes on high-write rollup tables; 5 new indexes apply only to low-write prompt & moderation tables).

## 3. Code-Level Optimizations Shipped

1. **Trending Isolate Cache (`src/lib/views-server.ts`)**: 120s bounded (max 100 entries) in-memory cache keyed by `(todayIST, classSlug, subject, limit)`.
2. **Ratings Index Cache (`src/lib/ratings-server.ts`)**: 60s in-memory cache for `getResourceRatingsIndex`, invalidated immediately when `submitResourceRating` persists a new vote.
3. **Immutable Metadata on Conflict (`src/lib/engagement-server.ts`)**: Dropped redundant `COALESCE(...)` overwrites on `resource_daily_time` and `section = excluded.section` on `page_daily_engagement`.
4. **Longer Active Checkpoint Backoff (`src/lib/engagement-tracker.ts`)**:
   - Site engagement: `[90s, 240s, 300s]` (was `[45s, 120s, 240s, 300s]`).
   - Resource reading time: `[120s, 300s]` (was `[60s, 180s, 300s]`).
   - Immediate flushes on route change, tab hide, idle pause, and page unload remain intact.
5. **5-Minute Integration Config Caches**:
   - `drive-integration-server.ts`: `30s → 5m`.
   - `cloudflare-integration-server.ts`: added `5m` isolate cache + `clearCloudflareIntegrationCache()`.
6. **DB-First Cloudflare Credentials (`src/lib/admin-d1-usage-server.ts`)**: Reordered lookup so `cloudflare_integration` in D1 takes precedence over env vars (`CF_ACCOUNT_ID`, `CF_D1_ANALYTICS_TOKEN`).

## 4. Projected Daily Usage After Deploying + Running Schema v5

| Metric | Before (Live 24h Log) | Projected After v5 + Deploy | Free-Tier Ceiling |
| :--- | ---: | ---: | ---: |
| `rows_written` / day | ~72,727 (72.7%) | **~22,000–32,000 (~22–32%)** | 100,000 |
| `rows_read` / day | ~2,135,999 (42.7%) | **~35,000–85,000 (~1–2%)** | 5,000,000 |

## 5. Applying & Maintenance

```bash
# Safe idempotent upgrade for existing v3-v5 remote DBs (adds missing columns via PRAGMA check before indexing):
node scripts/d1-migrate-v6.mjs --remote

# Fresh DB bootstrap:
npx wrangler d1 execute lambda-prep-db --remote --file=schema.sql

# Incremental index optimization + flicky_student_prompts table only:
npx wrangler d1 execute lambda-prep-db --remote --file=scripts/d1-optimize.sql
```

Optional periodic cleanup (keeps hourly tables small — run every 1–2 months):

```sql
DELETE FROM resource_hourly_views WHERE hour < strftime('%Y-%m-%dT%H:00:00.000Z', 'now', '-30 days');
DELETE FROM resource_hourly_time  WHERE hour < strftime('%Y-%m-%dT%H:00:00.000Z', 'now', '-30 days');
DELETE FROM site_hourly_stats     WHERE hour < strftime('%Y-%m-%dT%H:00:00.000Z', 'now', '-30 days');
```
