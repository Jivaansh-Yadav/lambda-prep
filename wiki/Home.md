# Lambda Prep — wiki

Lambda Prep is a study-resource portal for **ICSE 9, ICSE 10, ISC 11 and ISC 12**. It serves two catalogues per class — **CISCE** (board material) and **Community** (student-contributed) — plus persistent zero-account bookmarks, exam timetables, inline file issue reporting, and hands lesson traffic to **Doxxmarks** with tagged links.

- **Live site:** https://lambda-prep.pages.dev
- **Repository:** https://github.com/Jivaansh-Yadav/lambda-prep
- **Canonical origin:** `https://lambda-prep.pages.dev` (`SITE_URL` in `src/lib/lambda-prep.ts`)
- **Database:** Cloudflare D1 (`lambda-prep-db`, schema **v3**)

The repository README is the summary. This wiki is the detailed reference: one page per subsystem, written so the code can be picked up cleanly without reverse-engineering it.

## How the pieces fit

```text
Google Drive root
  └── GitHub Actions run (weekly cron + dispatched from /admin)
        ├── setup       → fetch Drive service-account JSON from Cloudflare D1 (drive_integration)
        ├── crawl       → scripts/drive-crawl/output/<class>/{cisce,community}.json
        ├── transform   → src/data/resources-{cisce,community}-<class>.json (+ shards + counts)
        └── commit      → push to main → Cloudflare Pages rebuild

Cloudflare Pages
  └── TanStack Start SSR (src/server.ts)
        ├── Static JSON datasets (src/data/) — code-split per class & source
        ├── Cloudflare D1 binding (env.DB) — analytics, counters, reports, integrations, caches
        └── Browser storage (localStorage + IndexedDB) — bookmarks, continue studying, preferences
```

Nothing content-shaped is written by hand. The datasets in `src/data/` are build products of the pipeline (currently **6,897 files** across 4 classes).

## Pages

| Page | Read this when |
| --- | --- |
| [Architecture](Architecture) | You need to understand the request path, SSR entry, security headers, routing, data loading, or docked footer |
| [Bookmarks-and-Student-QoL](Bookmarks-and-Student-QoL) | You are working on `/bookmarks`, IndexedDB backup mirror, live persistence checks, share links, Continue studying, Timetables, or inline Report an issue |
| [Resource-Search](Resource-Search) | You are touching `/resources` filename search: query syntax, facets, ranking, parallel shard loading, or the mobile filter sheet |
| [PDF-Viewer-and-Offline-Cache](PDF-Viewer-and-Offline-Cache) | You are working on the PDF.js reader, byte-range streaming, 7-day offline TTL, full-file-only Offline Cache badge, 429 retry + Drive preview fallback, ink layer, or DevTools console |
| [Resource-Pipeline](Resource-Pipeline) | You are changing the crawler, a transform, sharding, or the CI workflow |
| [Doxxmarks-and-Revision-Notes](Doxxmarks-and-Revision-Notes) | An “Open Doxxmarks” link lands on the wrong page, or exit counts look wrong |
| [Admin-and-Analytics](Admin-and-Analytics) | You are touching the passcode gate, Overview, **Reports**, Deep Analytics, PDF exports, or workflow tracker |
| [Database](Database) | You are working with Cloudflare D1 (`schema.sql` v3), rollups, counters, reports, or bookmark analytics |
| [Deployment](Deployment) | You are shipping, configuring D1 bindings/secrets, or debugging a Pages build |
| [SEO-and-Short-Links](SEO-and-Short-Links) | Canonical tags, sitemap, OG images, `/drive`, `/github` |
| [Operations-Runbook](Operations-Runbook) | Something is broken in production right now |
| [Changelog-and-Legacy-Decisions](Changelog-and-Legacy-Decisions) | You need to backtrack **why** a legacy behavior was removed or replaced and what ships instead |
| [Contributing](Contributing) | Local setup, conventions, tests, code style |

## Conventions used in this wiki

- Paths are relative to the repository root unless stated otherwise.
- “Dataset” means one of the committed JSON files under `src/data/`, produced by the pipeline.
- “Catalogue” means a UI surface: a class page, subject hub, or resources browser.
- Every timestamp shown in the UI uses IST (`Asia/Kolkata`) via `src/lib/time-labels.ts`.
