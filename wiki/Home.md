# Lambda Prep — The Complete Site Book

Welcome to the complete technical book for **Lambda Prep**, an edge-native study-resource portal serving **ICSE 9, ICSE 10, ISC 11, and ISC 12**. Every class organizes two independent catalogues — **CISCE** (official board papers & circulars) and **Community** (student-contributed notes, worksheets & past papers) — paired with zero-account bookmarks, a **30-day offline library** (plus 7-day recent reads), **2027 exam timetables & pastel wall posters**, **Fliky** study companion, inline file reporting, live Google Drive cross-sync, and Cloudflare D1 analytics.

- **Live site:** https://lambda-prep.pages.dev
- **Repository:** https://github.com/Jivaansh-Yadav/lambda-prep
- **Canonical origin:** `https://lambda-prep.pages.dev` (`SITE_URL` in `src/lib/lambda-prep.ts`)
- **Database:** Cloudflare D1 (`lambda-prep-db`, schema **v6**, **27 tables**, **15 lean indexes**)
- **Catalogue:** **6,897 files** (CISCE: **829** · Community: **6,068**)
- **Automated tests:** **81 test files, 500 tests passing** (`npm test`)
- **Agent guide:** [`AGENTS.md`](https://github.com/Jivaansh-Yadav/lambda-prep/blob/main/AGENTS.md)

---

## How the Whole System Fits Together

```text
Google Drive root
  ├── Weekly / On-Demand GitHub Actions (update-resources.yml)
  │     ├── setup       → fetch Drive credentials from D1 (drive_integration)
  │     ├── crawl       → scripts/drive-crawl/output/<class>/{cisce,community}.json
  │     ├── transform   → src/data/resources-{cisce,community}-<class>.json (+ shards + counts)
  │     └── commit      → push to main → Cloudflare Pages rebuild
  │
  └── Live Admin Sync & Cross-Sync (/admin → Sync resources)
        ├── OAuth 2.0 client/secret/refresh token → /api/admin/sync-download
        ├── Live BFS Drive folder tree (zero static catalog)
        └── File System Access API → streaming RFC 1321 MD5 + sync/ dated md5-index, local-md5-index & sync-log.txt

Cloudflare Pages (Nitro + TanStack Start SSR — src/server.ts)
  ├── Raw HTTP APIs: /api/resources/download · /api/files · /api/admin/sync-download
  │                  /api/analytics/beacon · /api/analytics/resource-time
  ├── Static JSON shards (src/data/) — code-split per class, source & subject
  ├── Cloudflare D1 binding (env.DB via AsyncLocalStorage) — 27 tables, graceful degraded mode
  └── Browser Storage (localStorage + IndexedDB + Cache API) — bookmarks, Progress Collections, 30-day offline + 7-day recent library, Flicky-Talkie history
```

---

## Book Table of Contents

### 1. Start Here

| Page | Read this when |
| :--- | :--- |
| [Architecture](Architecture) | You want the high-level system blueprint: SSR entry, request path, routing, docked footer, and directory layout |

### 2. Backend

| Page | Read this when |
| :--- | :--- |
| [Backend](Backend) | You need the full backend reference: `src/server.ts`, CSP & security headers, all 5 raw HTTP APIs, server function modules, dual Drive auth, and rate-limit status handling |
| [Database](Database) | You are working with Cloudflare D1 (`schema.sql` v6, all 27 tables, 15 lean indexes), `d1-migrate-v6.mjs`, hourly/daily rollups, migrations, or degraded mode |
| [D1-Optimization-Report](D1-Optimization-Report) | You want the live 24-hour D1 insights audit: top write/read offenders, legacy index cleanup, Worker caches, DB-first CF token precedence, and projected quota savings |
| [Admin-and-Analytics](Admin-and-Analytics) | You are working on `/admin`: passcode gate, Overview, Flicky Prompts Analytics, Admin Flicky Copilot, Reports/Messages/Contributions unread badges, Deep Analytics, Class × Subject matrix, PDF/MD/CSV exports, or workflow tracker |
| [Deployment](Deployment) | You are shipping to Cloudflare Pages, configuring D1 bindings/secrets (`ADMIN_PASSCODE`, `NVIDIA_*`), or debugging a build |

### 3. Frontend

| Page | Read this when |
| :--- | :--- |
| [Frontend](Frontend) | You need the full frontend reference: all routes (including `/flicky-talkie`, `/bookmarks`, `/offline`), mobile header cleanup, instant class filters, 25ms hover popout portal, spotlight shine, and DevTools diagnostics (`__lambdaStatus()`) |
| [Timetables-and-Fliky](Timetables-and-Fliky) | You are working on **ICSE/ISC 2027 timetables**, exact CISCE time parsing, high-contrast gap-day badges, handmade pastel PDF posters, Fliky's locked 3-tab panel + personal inbox notifications, **Flicky-Talkie AI chat**, or the New Year 2027 popup |
| [Resource-Search](Resource-Search) | You are touching `/resources` filename search: query syntax, synonyms, facets, instant class filters, parallel shard loading, or mobile filter sheet |
| [PDF-Viewer-and-Offline-Cache](PDF-Viewer-and-Offline-Cache) | You are working on PDF.js byte-range streaming, full-file Offline Cache badge, 30-day offline / 7-day recent TTL, 429 retry + Drive preview fallback, ink layer, or loading-screen study tips |
| [Bookmarks-and-Student-QoL](Bookmarks-and-Student-QoL) | You are working on `/bookmarks`, IndexedDB backup mirror, live storage persistence checks, zero-backend share links, Continue studying, Timetables, or inline Report an issue |
| [SEO-and-Short-Links](SEO-and-Short-Links) | Canonical tags, `/sitemap.xml`, OG images, `/drive` and `/github` short redirects |

### 4. Integrations

| Page | Read this when |
| :--- | :--- |
| [Integrations](Integrations) | You need the complete map of external services: Google Drive dual auth, Cloudflare (Pages/D1/GraphQL/RUM/Edge Cache), GitHub Actions, Doxxmarks, and browser Web APIs |
| [Admin-Sync-and-Cross-Sync](Admin-Sync-and-Cross-Sync) | You are working on **Admin → Sync resources**: 3-section UI with hover portal Info popovers, live Drive tree, OAuth & `/api/admin/sync-download` 404 fix, streaming RFC 1321 MD5, `<Lambda Prep>/sync/` dated artifacts with periodic checkpoints, Cross-Sync diff, and safe extra-file pruning |
| [Resource-Pipeline](Resource-Pipeline) | You are changing the weekly/on-demand Drive crawler, Python transforms, shard splitter, or CI workflow |
| [Doxxmarks-and-Revision-Notes](Doxxmarks-and-Revision-Notes) | An “Open Doxxmarks” link lands on the wrong page, or exit attribution counts look wrong |

### 5. Operations & Legacy Decisions

| Page | Read this when |
| :--- | :--- |
| [Operations-Runbook](Operations-Runbook) | Something is broken in production right now, or you need to run routine maintenance |
| [Changelog-and-Legacy-Decisions](Changelog-and-Legacy-Decisions) | You need to backtrack **every discarded legacy behavior**, why it was removed, what replaced it, and which files changed |
| [Contributing](Contributing) | Local setup, coding conventions, tests, and formatting |

---

## Conventions Used in This Book

- Paths are relative to the repository root unless stated otherwise.
- “Dataset” means a committed JSON file under `src/data/`, generated by the pipeline.
- “Catalogue” means a UI surface: a class page, subject hub, or resources browser.
- Every timestamp shown in the UI uses IST (`Asia/Kolkata`) via `src/lib/time-labels.ts`.
- All numbers (catalogue counts, test counts, table counts) reflect the live repository state — update them when the underlying scripts change.
