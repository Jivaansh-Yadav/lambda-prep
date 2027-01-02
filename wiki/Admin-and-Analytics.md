# Admin and analytics

`/admin` is a passcode-gated operations and analytics workspace (`noindex, nofollow`). Every admin server function independently verifies the HttpOnly session cookie via `requirePasscode()`.

## Navigation & sections

| Key | Sidebar label | Purpose |
| :--- | :--- | :--- |
| `overview` | **Overview** | Hero trend curve, 5 KPI tiles with period deltas, anomaly alerts, most-studied files, audience snapshot, latest commit, and the **Reports** summary card |
| `analytics` | **Deep analytics** | `Summary` & `Detailed` views merging Cloudflare Edge, RUM, D1 engagement, campaigns, Doxxmarks exits, **Flicky Prompts**, and **Class × Subject** breakdown |
| `ai-chat` | **Admin Fliky** | Copilot chat workspace grounded in `README.md`, `AGENTS.md`, full `schema.sql`, `wiki/*`, hybrid **Repomix XML** context, and live analytics (`NVIDIA_ADMIN_API_KEY`); runs with **no 45s timeout** (`timeoutMs: 0`) and caches the executive **AI Analytics Brief** for **5 minutes** server-side |
| `stats` | **Resource stats** | Sortable tables for file views, reading time, ratings, comments, and shares |
| `manage` | **Manage resources** | Live Google Drive library browser, GitHub Actions pipeline tracker & **Diff viewer**, plus the 3-section **[Sync resources & Cross-Sync](Admin-Sync-and-Cross-Sync)** panel (OAuth live tree, RFC 1321 MD5 verification, `<Lambda Prep>/sync/` dated artifacts & auto-save) |
| `contributions` | **Contributions** | Review student-submitted notes/papers (`approve` / `reject`) with optional review notes pushed to Fliky's inbox |
| `messages` | **Contact messages** | Triage footer contact submissions and send in-app team replies pushed to the student's Fliky inbox |
| `issues` | **Reports** | Full inbox for student-flagged file reports (`resource_issues`), filterable by status (`open`, `reviewing`, `resolved`, `dismissed`), with admin resolution notes |
| `logs` | **Logs & debug** | In-memory redacted verbose console log buffer (400 entries, zero D1 reads/writes) with on/off toggle, **Short / Verbose** modes, timestamps/metadata/debug toggles, per-scope chips, search, copy & clear (`admin-debug-logs.tsx`) |

> Shortcut keys (`1`–`9`) jump between sections, `Cmd/Ctrl + K` opens the **Command Palette** (jump to any tab, timeframe, resource folder, or search query), `/` focuses search inside tables/inboxes, `Esc` closes modals, and `↑ / ↓` step through contributions, messages, and file reports.

## Time ranges & rolling vs calendar windows

Defined in `src/lib/admin-ranges.ts`:
- Primary selections: **`24h`** *(default)*, **`today`**, `7d`, `14d`, `30d`, `90d`, `365d`, `all`.
- **More** submenu: **`30m`**, **`1h`**, **`6h`**, **`12h`**, and **Custom range…**.
- **Rolling `24h` / sub-day vs `today`:**
  - When **`24h`** or a sub-day window (`30m`–`12h`) is selected, totals and curves pull from **hourly UTC buckets** (`site_hourly_stats`, `resource_hourly_views`, `resource_hourly_time`) bounded to `hour <= untilHour`.
  - When **`today`** is selected, totals stay strictly pinned to **today's IST calendar row** (`00:00 IST` onward in `site_daily_stats`, `resource_daily_views`, `resource_daily_time`), compared against yesterday's matching elapsed window.

## Overview highlights

- **Period-over-period deltas**: KPI badges show percentage or point change versus the prior matching window (e.g., last 7d vs prior 7d).
- **Anomaly & alert highlights**: Flags schema drift (`schema_version < 6` or missing tables), open student file reports, bounce-rate spikes, traffic drops, and high daily D1 write estimates.
- **Reports card**: Displays the latest 5 student-reported files right on Overview with status pills, open count badge, and a direct **Open Reports →** button.

## Deep analytics, Class × Subject & Flicky Prompts

`src/lib/analytics-merge.ts` merges Cloudflare Edge GraphQL, Cloudflare Web Analytics (RUM), D1 engagement rollups, UTM campaigns, and Doxxmarks exits. `src/lib/analytics-breakdown.ts` attributes views, reading time, ratings, comments, shares, and Doxxmarks exits into canonical classes (`ICSE 9`, `ICSE 10`, `ISC 11`, `ISC 12`) and subjects:
- **Summary mode**: Compact class & subject summary cards/tables alongside key trends.
- **Detailed mode**: Sortable class table, subject filter & search, `By subject` view, and full `Class × Subject` matrix with interactive charts (`isAnimationActive={false}`).
- **Flicky Prompts Analytics (`flicky-prompts-panel.tsx`)**: Per-user (`user_id`) log of student prompts sent to Flicky-Talkie (`flicky_student_prompts`), showing prompt count, text-only attachment signaller (e.g. `File attached (PDF)` — never storing files), IST day, and exact UTC timestamp.

## Exports (PDF, Markdown, CSV)

`src/lib/admin-export.ts` renders exports **entirely client-side**:
- **PDF** (`jspdf` + `jspdf-autotable`): Branded with the **Lambda Prep SVG logo**, export timestamp + analytics window, cover KPI tiles, dynamic **2-column Report Index** with live page numbers, native vector bar charts, every sorting expanded completely without truncation (classes, subjects by views & reading time, Class × Subject matrix, pages by views & reading time, countries/devices/browsers/referrers, searches, campaigns, Doxxmarks exits, all resource files/time/ratings/comments/shares), and `Page X of Y` footers.
- **Markdown** & **CSV**: Clean structured downloads for both full analytics reports and individual sections.

## Engagement tracker

`src/lib/engagement-tracker.ts` combines delta flushes and `sendBeacon` on route-change/hide with **adaptive active checkpoints** (`90s → 240s → 300s` for site, `120s → 300s` for resource reading, paused automatically whenever the tab is hidden or idle). This catches dropped mobile beacons and smooths active reading time while staying small inside Cloudflare D1's free 100k writes/day limit.

## Workflow tracker & diff viewer

- Dispatches and monitors `.github/workflows/update-resources.yml`, grouping `[Category]`-tagged steps (`Setup`, `Crawl`, `Datasets`, `Commit`).
- Polls every 3 seconds while a run is live and guards against double-dispatch.
- **Diff viewer**: Compares any two workflow runs to inspect which files were added, renamed, or removed before or after syncing.

## Schema version guard

Checks `schema_version` in D1 on unlock via `getAdminSchemaStatus()` (`src/lib/schema-version-server.ts`). If the database is behind `EXPECTED_SCHEMA_VERSION` (`6`) or missing required tables (`site_hourly_stats`, `resource_issues`, `resource_bookmarks`, `bookmark_daily_stats`, `flicky_student_prompts`, `schema_version`), Overview displays a critical alert banner with the missing table names.

## Single clock (IST)

All chart axes, tooltips, table cells, and timestamps format in `Asia/Kolkata` via `src/lib/time-labels.ts`. Hourly UTC buckets keep their `:30` IST minute offset so ticks never mislabel bucket boundaries.


---

## Live Cloudflare D1 Usage & Category Breakdown (UTC)

Added in Schema v4 (`src/lib/admin-d1-usage-server.ts`, `src/lib/d1-usage-categories.ts`, `src/components/lambda-prep/admin-analytics/d1-usage-panel.tsx`):

- Queries Cloudflare GraphQL (`d1AnalyticsAdaptiveGroups` + `d1QueriesAdaptiveGroups`) using `CF_D1_ANALYTICS_TOKEN` (optional least-privilege override) or the existing `cloudflare_integration.rum_api_token` (`Account → Analytics → Read`).
- **Zero extra D1 writes:** Cached 5 minutes strictly in Worker memory.
- **Dual UTC free-tier gauges:** `rows_written / 100,000` and `rows_read / 5,000,000` with live countdown to `00:00:00 UTC`.
- **Sortable category breakdown:** Groups real SQL statements into *Resource Views & Trending*, *PDF Reading Time*, *Page & Site Engagement*, *Dimensions*, *Search*, *Comments*, *Ratings*, *Shares*, *Bookmarks*, *Attribution*, *Moderation*, *Admin Cache*, and *Other*.
- **Overview alerts:** Triggers warnings when UTC writes pass 60k (critical at 80k) or reads pass 3.5M (critical at 4.5M), naming the top culprit category.
