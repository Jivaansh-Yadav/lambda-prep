# Admin and analytics

`/admin` is a passcode-gated operations and analytics workspace (`noindex, nofollow`). Every admin server function independently verifies the HttpOnly session cookie via `requirePasscode()`.

## Navigation & sections

| Key | Sidebar label | Purpose |
| :--- | :--- | :--- |
| `overview` | **Overview** | Hero trend curve, 5 KPI tiles with period deltas, anomaly alerts, most-studied files, audience snapshot, latest commit, and the **Reports** summary card |
| `analytics` | **Deep analytics** | `Summary` & `Detailed` views merging Cloudflare Edge, RUM, D1 engagement, campaigns, Doxxmarks exits, and **Class × Subject** breakdown |
| `stats` | **Resource stats** | Sortable tables for file views, reading time, ratings, comments, and shares |
| `manage` | **Manage resources** | Live Google Drive library browser, GitHub Actions pipeline tracker & **Diff viewer**, plus the 3-section **[Sync resources & Cross-Sync](Admin-Sync-and-Cross-Sync)** panel (OAuth live tree, RFC 1321 MD5 verification, `<Lambda Prep>/sync/` dated artifacts & auto-save) |
| `contributions` | **Contributions** | Review student-submitted notes/papers (`approve` / `reject`) |
| `messages` | **Contact messages** | Triage footer contact submissions |
| `issues` | **Reports** | Full inbox for student-flagged file reports (`resource_issues`), filterable by status (`open`, `reviewing`, `resolved`, `dismissed`), searchable, CSV-exportable, arrow-key navigable |

> Shortcut keys `1`–`7` jump between sections, `Cmd/Ctrl + K` opens the **Command Palette** (jump to any tab, timeframe, resource folder, or search query), `/` focuses search inside tables/inboxes, `Esc` closes modals, and `↑ / ↓` step through contributions, messages, and file reports.

## Time ranges & rolling vs calendar windows

Defined in `src/lib/admin-ranges.ts`:
- Primary selections: **`24h`** *(default)*, **`today`**, `7d`, `14d`, `30d`, `90d`, `365d`, `all`.
- **More** submenu: **`30m`**, **`1h`**, **`6h`**, **`12h`**, and **Custom range…**.
- **Rolling `24h` / sub-day vs `today`:**
  - When **`24h`** or a sub-day window (`30m`–`12h`) is selected, totals and curves pull from **hourly UTC buckets** (`site_hourly_stats`, `resource_hourly_views`, `resource_hourly_time`) bounded to `hour <= untilHour`.
  - When **`today`** is selected, totals stay strictly pinned to **today's IST calendar row** (`00:00 IST` onward in `site_daily_stats`, `resource_daily_views`, `resource_daily_time`), compared against yesterday's matching elapsed window.

## Overview highlights

- **Period-over-period deltas**: KPI badges show percentage or point change versus the prior matching window (e.g., last 7d vs prior 7d).
- **Anomaly & alert highlights**: Flags schema drift (`schema_version < 3` or missing tables), open student file reports, bounce-rate spikes, traffic drops, and high daily D1 write estimates.
- **Reports card**: Displays the latest 5 student-reported files right on Overview with status pills, open count badge, and a direct **Open Reports →** button.

## Deep analytics & Class × Subject breakdown

`src/lib/analytics-merge.ts` merges Cloudflare Edge GraphQL, Cloudflare Web Analytics (RUM), D1 engagement rollups, UTM campaigns, and Doxxmarks exits. `src/lib/analytics-breakdown.ts` attributes views, reading time, ratings, comments, shares, and Doxxmarks exits into canonical classes (`ICSE 9`, `ICSE 10`, `ISC 11`, `ISC 12`) and subjects:
- **Summary mode**: Compact class & subject summary cards/tables alongside key trends.
- **Detailed mode**: Sortable class table, subject filter & search, `By subject` view, and full `Class × Subject` matrix with interactive charts (`isAnimationActive={false}`).

## Exports (PDF, Markdown, CSV)

`src/lib/admin-export.ts` renders exports **entirely client-side**:
- **PDF** (`jspdf` + `jspdf-autotable`): Branded with the **Lambda Prep SVG logo**, export timestamp + analytics window, cover KPI tiles, dynamic **2-column Report Index** with live page numbers, native vector bar charts, every sorting expanded completely without truncation (classes, subjects by views & reading time, Class × Subject matrix, pages by views & reading time, countries/devices/browsers/referrers, searches, campaigns, Doxxmarks exits, all resource files/time/ratings/comments/shares), and `Page X of Y` footers.
- **Markdown** & **CSV**: Clean structured downloads for both full analytics reports and individual sections.

## Engagement tracker

`src/lib/engagement-tracker.ts` combines delta flushes and `sendBeacon` on route-change/hide with **adaptive active checkpoints** (`15s → 45s → 60s → 120s`, paused automatically whenever the tab is hidden or idle). This catches dropped mobile beacons and smooths active reading time while staying small inside Cloudflare D1's free 100k writes/day limit.

## Workflow tracker & diff viewer

- Dispatches and monitors `.github/workflows/update-resources.yml`, grouping `[Category]`-tagged steps (`Setup`, `Crawl`, `Datasets`, `Commit`).
- Polls every 3 seconds while a run is live and guards against double-dispatch.
- **Diff viewer**: Compares any two workflow runs to inspect which files were added, renamed, or removed before or after syncing.

## Schema version guard

Checks `schema_version` in D1 on unlock via `getAdminSchemaStatus()` (`src/lib/schema-version-server.ts`). If the database is behind `EXPECTED_SCHEMA_VERSION` (`3`) or missing required tables (`site_hourly_stats`, `resource_issues`, `resource_bookmarks`, `bookmark_daily_stats`, `schema_version`), Overview displays a critical alert banner with the missing table names.

## Single clock (IST)

All chart axes, tooltips, table cells, and timestamps format in `Asia/Kolkata` via `src/lib/time-labels.ts`. Hourly UTC buckets keep their `:30` IST minute offset so ticks never mislabel bucket boundaries.
