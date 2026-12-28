<div align="center">

<img src="https://capsule-render.vercel.app/api?type=waving&color=0:04070f,52:101c33,100:3b82f6&height=230&section=header&text=%CE%9B%20Lambda%20Prep&fontSize=46&fontColor=eaf2ff&fontAlignY=40&desc=ICSE%20%26%20ISC%20study%20hub%20%E2%80%A2%206%2C900%2B%20curated%20files%20%E2%80%A2%20Edge-native%20on%20Cloudflare&descSize=16&descAlignY=63&animation=twinkling" alt="Lambda Prep" width="100%">

<img src="https://readme-typing-svg.demolab.com?font=JetBrains+Mono&weight=500&size=18&duration=3100&pause=900&color=60a5fa&center=true&vCenter=true&width=780&lines=ICSE+9%2C+ICSE+10%2C+ISC+11+%26+ISC+12+%E2%80%94+CISCE+%26+Community;Cloudflare+D1+analytics%2C+bookmarks%2C+reports+%26+live+sync;Zero-account+bookmarks+with+IndexedDB+backup+%26+share+links;Automated+Google+Drive+pipeline+via+GitHub+Actions" alt="Lambda Prep highlights" />

<br />

<a href="https://lambda-prep.pages.dev"><img src="https://img.shields.io/badge/Live-lambda--prep.pages.dev-3b82f6?style=flat-square&logo=cloudflare&logoColor=white&labelColor=04070f" alt="Live site" /></a>
<img src="https://img.shields.io/badge/Resources-6%2C897%2B-22c55e?style=flat-square&labelColor=04070f" alt="6,897+ resources" />
<img src="https://img.shields.io/badge/TanStack%20Start-React%2019-60a5fa?style=flat-square&logo=react&logoColor=61dafb&labelColor=04070f" alt="TanStack Start and React 19" />
<img src="https://img.shields.io/badge/TypeScript-5.8-3178c6?style=flat-square&logo=typescript&logoColor=white&labelColor=04070f" alt="TypeScript" />
<img src="https://img.shields.io/badge/Tailwind%20CSS-4-06b6d4?style=flat-square&logo=tailwindcss&logoColor=white&labelColor=04070f" alt="Tailwind CSS 4" />
<img src="https://img.shields.io/badge/Database-Cloudflare%20D1-f6821f?style=flat-square&logo=cloudflare&logoColor=white&labelColor=04070f" alt="Cloudflare D1" />
<img src="https://img.shields.io/badge/Tests-407%20passing-10b981?style=flat-square&logo=vitest&logoColor=white&labelColor=04070f" alt="407 tests passing" />
<img src="https://img.shields.io/badge/Schema-v3-8b5cf6?style=flat-square&labelColor=04070f" alt="Schema version 3" />
<img src="https://img.shields.io/badge/License-Proprietary-64748b?style=flat-square&labelColor=04070f" alt="Proprietary license" />

<br />

<p>
  <a href="#features">Features</a> &middot;
  <a href="#routes">Routes</a> &middot;
  <a href="#catalogue-snapshot">Catalogue</a> &middot;
  <a href="#data-pipeline">Pipeline</a> &middot;
  <a href="#quick-start">Quick Start</a> &middot;
  <a href="#deployment">Deployment</a> &middot;
  <a href="#documentation">Wiki</a>
</p>

<sub><b>Public site, proprietary source.</b> Every subsystem has an in-depth reference inside the <a href="https://github.com/Jivaansh-Yadav/lambda-prep/wiki">wiki</a> (versioned in <code>wiki/</code>).</sub>

</div>

---

## Overview

**Lambda Prep** is an edge-rendered study-resource portal built for **ICSE 9, ICSE 10, ISC 11, and ISC 12** students. Each class organizes two independent catalogues — **CISCE** (official board papers & circulars) and **Community** (student-contributed notes, worksheets & past papers) — crawled automatically from a single Google Drive root and served cleanly through **Cloudflare Pages** and **Cloudflare D1**.

Chapter video lessons live on the companion **Doxxmarks** site; every hand-off link carries tagged UTMs (`utm_source=lambda-prep`, `utm_medium=lp|class-hub`) and logs session exits in D1 so traffic attribution remains auditable end to end.

---

## Catalogue Snapshot

> Auto-generated from `src/data/resource-counts.json` by `scripts/count-resources.py` (**6,897 files** total):

| Class | Board | CISCE | Community | Total |
| :--- | :---: | ---: | ---: | ---: |
| **Class 9** (`icse-9`) | ICSE | 27 | 10 | **37** |
| **Class 10** (`icse-10`) | ICSE | 370 | 5,221 | **5,591** |
| **Class 11** (`isc-11`) | ISC | 42 | 43 | **85** |
| **Class 12** (`isc-12`) | ISC | 390 | 794 | **1,184** |
| **Grand Total** | | **829** | **6,068** | **6,897** |

---

## Features

### For Students

- **Dedicated Bookmarks Hub (`/bookmarks`)** — Zero-account bookmarks manager accessible from the header icon button (with live count badge) and the **My bookmarks** button in *Continue studying*. Organize files under custom labels, search across everything, edit labels inline with multi-select checkmarks, rename/delete labels, and import/export via URL hash links or JSON backups.
- **Persistent Dual-Layer Storage** — Bookmarks mirror between versioned `localStorage` and **IndexedDB** (`lambda-prep-study-db`), automatically re-verify `navigator.storage.persisted()` and `permissions` on load/focus/visibility change, display live `localStorage` / `IndexedDB` health with a manual sync button, and offer one-click persistent-storage requests.
- **Zero-Backend Share Links** — Share one label (`#study-list=...`) or every label (`#bookmarks=...`) with a built-in **Copy** button. Payloads are URL-safe base64 JSON in the URL hash — nothing touches the server, and recipients merge a copy directly into their own browser.
- **Streamlined Resource Bookmark Picker** — Clicking the bookmark button inside any resource viewer opens a focused multi-select label checklist with checkmarks and an inline **Add label** input.
- **Continue Studying Strip** — Enlarged 3-column local strip of recently viewed PDFs (with last page tracking) on Home and Class Hubs.
- **Exam Timetables & Countdown Planner (`/timetables`)** — Live days-left countdown tied into ICSE 2027 & ISC 2027 exam schedules with quick links to subject resources.
- **Offline Library (`/offline`) & Resilient PDF Reader** — Redesigned `/offline` library matching site aesthetics with search, live online/offline status, storage usage, 7-day expiry countdowns, and PDF/image playback. Adaptive byte-range PDF.js streaming (`pdf-range-transport.ts`), strict **full-file-only** *Offline Cache* badge, automatic **7-day TTL** for both `offline-pdfs-v1` and `pdf-chunks-v1`, **3 paused retries (3s countdown window)** on HTTP `429`/`503` followed by a heavy-load notice banner + Google Drive preview iframe fallback (with dark-mode invert support), upgraded Excalidraw-style taper pen with fast-stroke flush fix, and randomized study tips / subject puns on the loading screen.
- **Inline “Report an issue”** — Flag broken links, wrong papers, typos, or missing pages right from the resource viewer with the Drive file ID pre-attached; reports land straight in the Admin **Reports** inbox.
- **Instant Class Filters, Desktop Hover Popout & Clean Mobile Header** — One-tap class filters (`ICSE 9`, `ICSE 10`, `ISC 11`, `ISC 12`) sit directly before preset category chips on `/resources`. Hovering any resource card for **200ms** on desktop opens a viewport-clamped portal popout with the full title, size, views, comments, and ratings (cached 5 min). On mobile (`<=800px`), the hamburger menu is gone, Contribute compacts to a circular icon badge, and the theme toggle sits cleanly in the top-right corner.
- **Fast Search & Virtualised Viewing** — Global Fuse.js filename search (`/resources`) with bounded parallel retryable shard loading (`SHARD_CONCURRENCY = 6`), virtualised grids (`@tanstack/react-virtual`), dark-mode PDF invert toggle, fullscreen reader, ratings, views, shares, comments, trending strips, brand-styled QR codes, bilingual UI (`en-US`, `zh-CN`), and clean DevTools diagnostics (`await __lambdaStatus()`).

### For Admin (`/admin`)

- **Passcode-Gated Workspace** — Verified server-side via `requirePasscode()` and HttpOnly session cookie (`noindex, nofollow`).
- **Executive Overview + Reports Card** — Hero trend curve, 5 KPI tiles with **period-over-period deltas**, live **anomaly & alert highlights** (bounce spikes, traffic dips, open reports, D1 write usage, schema drift), most-studied files, audience snapshot, latest commit card, and a dedicated **Reports** card showing recent file reports.
- **Deep Analytics (`Summary` & `Detailed`)** — Combines Cloudflare Edge GraphQL, Cloudflare Web Analytics (RUM), D1 engagement rollups, campaign attribution, Doxxmarks exits, and **Class × Subject** breakdown charts/tables/matrix.
- **Granular Time Ranges** — `24h` (default), `today`, `7d`, `14d`, `30d`, `90d`, `365d`, `all`, plus a **More** submenu with `30m`, `1h`, `6h`, `12h`, and **Custom range…**. Rolling `24h`/sub-day windows read true hourly D1 buckets while `today` stays strictly pinned to `00:00 IST`.
- **Smart Backoff Engagement Tracker** — Delta flushes + send-on-leave beacon paired with adaptive active checkpoints (`15s → 45s → 60s → 120s`, only while visible and active) for accurate reading time inside Cloudflare D1's free write tier.
- **Complete Client-Side Exports (PDF / Markdown / CSV)** — Branded PDF reports with the Lambda Prep SVG logo, cover KPI summary, dynamic 2-column index with real page numbers, native vector bar charts, every sorting expanded in full, export timestamp, and `Page X of Y` footers.
- **Command Palette (`Cmd/Ctrl + K`) & Keyboard Shortcuts** — Jump straight to tabs, timeframes, folders, or search; use `/`, `Esc`, and arrow keys inside tables and review queues.
- **Live Google Drive Sync & Cross-Sync (`/admin → Sync resources`)** — Clean 3-section panel (**1. Cloud Drive**, **2. Local Folder**, **3. Cross-Sync**) with viewport-clamped **hover `i` info popovers**. Fetches the **live** Drive folder tree (zero static catalog), authenticates via **OAuth 2.0 Client/Secret/Refresh Token** through `/api/admin/sync-download` (eliminating `404`s on new uploads and shortcuts), verifies local files using a pure streaming **RFC 1321 MD5** hasher, periodically auto-saves `md5-index.json`, `local-md5-index.json`, and `sync-log.txt` plus timestamped snapshots (`*-YYYY-MM-DD_HH-mm-ss.*`) inside `<Lambda Prep>/sync/` beside `ICSE`/`ISC`, diffs Drive vs Local, and safely prunes extra files.
- **Pipeline Tracker, Diff Viewer & Schema Guard** — Trigger and monitor GitHub Actions step-by-step by `[Category]`, inspect added/renamed/removed files between runs, and get automatic alerts when D1 lags behind expected schema version (`v3`).
- **Single Clock (IST)** — Every axis tick, tooltip, table cell, and timestamp runs through `src/lib/time-labels.ts` (`Asia/Kolkata`).

---

## Routes

| Route | Purpose |
| :--- | :--- |
| `/` | Landing page — hero, metrics strip, Continue studying, class cards, FAQ |
| `/classes/$classId` | Class hub (`icse-9`, `icse-10`, `isc-11`, `isc-12`), stream tabs, exam countdown badge |
| `/classes/$classId/$subjectSlug` | Subject hub — folder grid, trending strip, ratings, deep-linked previews |
| `/resources` | Global Fuse.js filename search with instant class filters, preset category chips, and mobile filter sheet |
| `/resources/cisce` · `/resources/community` | Source-scoped browsers sharing one viewer & bookmarking UI |
| `/bookmarks` | Dedicated bookmarks & labels hub (manage, search, share, copy, backup, import) |
| `/offline` | Redesigned Offline Library for 7-day cached PDFs & images with search and expiry countdowns |
| `/timetables` · `/timetables/$examSlug` | Exam schedules & countdown planners (`icse-2027`, `isc-2027`) |
| `/contribute` | Student submission form (Drive link or direct upload) |
| `/admin` | Passcode-gated dashboard (`overview`, `analytics`, `stats`, `manage` + live Sync/Cross-Sync, `contributions`, `messages`, `issues`/Reports) |
| `/sitemap.xml` | Dynamic XML sitemap built from `SITE_URL` |
| `/drive` · `/github` | `302` short redirects handled at both edge (`_redirects`) and SSR |

---

## Data Pipeline

`.github/workflows/update-resources.yml` runs every **Monday at 03:23 UTC** and on demand from `/admin`. Every step name carries a `[Category]` tag so the Admin Panel renders live per-category progress.

```text
[Setup]     checkout · Node 20 · Python 3.11 · fetch Drive creds from D1 (drive_integration)
[Crawl]     generate-drive-json.js       → output/<class>/{cisce,community}.json
[Datasets]  transform-resources.py       → src/data/resources-*.json
            split-resources-dataset.py   → per-subject shards
            sort-manifest-subjects.py    → Featured first, then A–Z
            count-resources.py           → src/data/resource-counts.json
[Commit]    remove creds · diff summary · commit + push (triggers Cloudflare Pages deploy)
```

Fail-fast by design, protected by a `concurrency` group (`update-resource-datasets`) and a 30-minute timeout.

---

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Framework** | TanStack Start · TanStack Router · React 19 · TypeScript 5.8 |
| **Build & Edge** | Vite 8 · Nitro (`cloudflare-pages` / `cloudflare-module`) · Cloudflare Pages |
| **Database** | Cloudflare D1 (SQLite) via request-scoped `AsyncLocalStorage` (`env.DB`) |
| **Styling & UI** | Tailwind CSS 4 · Radix UI primitives · Lucide icons · Recharts |
| **Search & Lists** | Fuse.js · `@tanstack/react-virtual` · `cmdk` |
| **Exports & Media** | `jspdf` + `jspdf-autotable` · `@videojs/react` (HLS) · bundled QR encoder |
| **Quality** | Vitest (67 suites, 407 tests) · ESLint · Prettier |

---

## Recent Changes & Legacy Replacements

Full backtracking history (what was removed, why, and which files changed) lives in **[Changelog & Legacy Decisions](https://github.com/Jivaansh-Yadav/lambda-prep/wiki/Changelog-and-Legacy-Decisions)**.

| Area | Legacy behavior removed | Why | Current solution |
| :--- | :--- | :--- | :--- |
| **Offline Cache badge** | Shown on partial `512 KiB` chunk cache hits | Misled users into thinking the full PDF was saved offline | Shown **only** for full-file offline storage (`offline-pdfs-v1` or `progressiveDone === true`) |
| **Offline / chunk TTL** | Cached forever with no age expiry | Stale files piled up without refreshing | **7-day TTL** enforced in both `offline-pdfs-v1` and `pdf-chunks-v1` |
| **HTTP 429 / 503 errors** | Immediate duplicate retry + dead-end error screen | Doubled Drive quota bursts & blocked reading | **1 request per attempt**, **3×3s paused retries** with live countdown, then heavy-load banner + Google Drive preview iframe |
| **Fallback banner overlap** | `.content-sandbox-frame iframe` covered notice bar | Global `position: absolute; inset: 0;` rule overlapped the banner | Reused `.pdf-fallback-wrap` + `.pdf-reader-viewport.is-fallback` for a pinned banner above a flush iframe |
| **Ink layer fast strokes** | Pending rAF could miss fast pen/taper flicks | Strokes vanished until the next stroke triggered repaint | `pendingStrokesRef`, cancelled stale rAF, `getCoalescedEvents()`, synchronous `pointerup` flush, stronger taper width contrast |
| **Search chunk loading** | Unretried sequential imports & SW HTML caching | Triggered stale-chunk flashes after deploys | Parallel retryable batches (`SHARD_CONCURRENCY = 6`), partial-failure resilience, `vite:preloadError` reload guard, SW HTML guard |
| **`/admin` SSR leak** | `getAdminSiteEngagement` mixed into `engagement-server.ts` | Leaked `node:async_hooks` into client bundle | Extracted pure `admin-engagement-server.ts` + `useOptionalI18n()` root error guard |
| **Admin Sync tree & 404s** | Static JSON tree + routed live files to public `/api/resources/download` | Hid newly uploaded Drive files and 404'd unindexed files & shortcuts | **Live Google Drive tree** + OAuth-preferred `/api/admin/sync-download` proxy with `429`/`503` backoff & `422` Workspace skip |
| **Admin MD5 & Cross-Sync** | Root-level `md5-index.json`, end-only saves, truncated 60-line logs | Missed changed PDFs, kept stale extras, lost logs/history on interrupt | Streaming **RFC 1321 MD5** (`md5-hash.ts`), `<Lambda Prep>/sync/` folder beside `ICSE`/`ISC` with periodic 15-file/15s auto-save + dated snapshots (`*-YYYY-MM-DD_HH-mm-ss.*`), Cross-Sync diff, safe scoped pruning, full `sync-log.txt` |
| **Admin Sync UI** | Cluttered 6-block UI, broken `Custom…` speed cap, inline clipping `(i)` popups | Confused admin workflow, hid custom KB/s input, and clipped popups outside viewport | Clean **3-section UI** (**1. Cloud Drive**, **2. Local Folder**, **3. Cross-Sync**), working `Custom…` KB/s input, busy button guards, and **hover-triggered viewport-clamped `i` portal popovers** |
| **Card hover popout** | Triggered on the embedded PDF viewer area | Distracted while reading instead of previewing cards in lists | 200ms portal popout exclusively on `[data-pdf-preview-id]` cards across search, lists, Continue studying, Bookmarks & Offline |
| **Search & Mobile Header** | Class filter buried in drawer; mobile hamburger + wide Contribute button | Slow class scoping and crowded mobile bar | Instant class chips before presets; removed mobile hamburger, circular Contribute icon, top-right theme toggle |
| **DevTools console** | Raw stack warnings & silent background tasks | Looked noisy while hiding cache/SW health | Styled, deduplicated `λ <scope>` milestones + `await __lambdaStatus()` helper |

---

## Project Structure

```text
lambda-prep/
├── schema.sql                       # Complete Cloudflare D1 DDL (schema v3, 26 tables)
├── wrangler.toml                    # Cloudflare Pages + D1 binding (lambda-prep-db)
├── src/
│   ├── server.ts                    # SSR entry, short links, CSP & security headers
│   ├── routes/                      # index · bookmarks · offline · classes.* · resources.*
│   │                                # timetables.* · contribute · admin · sitemap[.]xml
│   ├── components/lambda-prep/      # Shell, PDF reader & ink layer, hover popout, label picker, report modal
│   │   └── admin-analytics/         # Overview, Deep Analytics, Class×Subject, Command Palette, 3-section Sync panel
│   ├── lib/                         # db (D1) · md5-hash · cross-sync · browser-folder-sync · resource-sync
│   │                                # admin-sync-download-server · drive-integration-server · study-storage
│   │                                # offline-pdf-store · pdf-cache-api · pdf-range-transport · pdf-hover-preview
│   │                                # dev-console · admin-engagement-server · admin-export · time-labels (IST)
│   └── data/                        # Generated JSON catalogues, manifests & resource-counts.json
├── scripts/                         # Drive crawler, transforms, shard splitter, count generator
├── public/                          # sw.js · _headers · _redirects · robots.txt · OG assets
├── wiki/                            # Versioned source of the GitHub wiki
└── .github/workflows/               # update-resources.yml
```

---

## Quick Start

```bash
git clone https://github.com/Jivaansh-Yadav/lambda-prep.git
cd lambda-prep
npm install            # or: bun install
npm run dev            # Vite dev server on http://localhost:3000
npm run test           # Vitest (67 test files, 407 tests)
npm run lint           # ESLint correctness check
npm run format         # Prettier formatting (opt-in)
```

### Database & Environment Setup

Apply the full D1 schema (safe to re-run — uses `IF NOT EXISTS` and `ON CONFLICT`):

```bash
npx wrangler d1 execute lambda-prep-db --remote --file=schema.sql
```

| Variable | Where | Purpose |
| :--- | :--- | :--- |
| `DB` (binding) | `wrangler.toml` / Pages | Cloudflare D1 binding (`lambda-prep-db`) |
| `ADMIN_PASSCODE` | Pages secret | Gates `/admin` and all admin server functions |
| `VITE_CF_BEACON_TOKEN` | Build env (optional) | Overrides Web Analytics tag (`off` disables in forks) |
| `CLOUDFLARE_ACCOUNT_ID` | GitHub Actions secret | Used by pipeline to read `drive_integration` from D1 |
| `CLOUDFLARE_D1_API_TOKEN` | GitHub Actions secret | Scoped D1 read token for `fetch-credentials.mjs` |
| `CLOUDFLARE_D1_DATABASE_ID` | GitHub Actions secret (optional) | Auto-read from `wrangler.toml` when omitted |
| `SERVICE_ACCOUNT` | GitHub Actions secret (optional) | Raw Google service-account fallback |

Without a D1 binding, the public catalogue, search, bookmarks, and timetables continue to work smoothly; server counters and `/admin` degrade gracefully to a `"not configured"` state.

---

## Deployment

```bash
npm run build:pages    # Outputs dist/ with _worker.js, static assets, _headers & _redirects
```

Cloudflare Pages settings:
- **Build command:** `npm install && npm run build:pages`
- **Output directory:** `dist`
- **Node version:** `22` (pinned via `.nvmrc`)
- **Compatibility flag:** `nodejs_compat`
- **D1 binding:** `DB` → `lambda-prep-db`

---

## Documentation

The complete book of the site lives in the **[GitHub Wiki](https://github.com/Jivaansh-Yadav/lambda-prep/wiki)** and is versioned in `wiki/` (`scripts/push-wiki.sh` publishes updates).

| Section | Wiki Page | Covers |
| :--- | :--- | :--- |
| **Start Here** | [Home](https://github.com/Jivaansh-Yadav/lambda-prep/wiki/Home) | Master table of contents and how every subsystem fits together |
| **Start Here** | [Architecture](https://github.com/Jivaansh-Yadav/lambda-prep/wiki/Architecture) | SSR entry, request path, routes (including `/offline`), security headers, CSP, docked footer |
| **Backend** | [Backend Handbook](https://github.com/Jivaansh-Yadav/lambda-prep/wiki/Backend) | `src/server.ts`, all 5 raw HTTP APIs, server function modules, dual Drive auth, hardening |
| **Backend** | [Database](https://github.com/Jivaansh-Yadav/lambda-prep/wiki/Database) | Cloudflare D1 schema v3 (all 26 tables), rollups, migrations, degraded mode |
| **Backend** | [Admin & Analytics](https://github.com/Jivaansh-Yadav/lambda-prep/wiki/Admin-and-Analytics) | Overview, Reports inbox, Deep Analytics, Class × Subject matrix, PDF exports, workflow tracker |
| **Backend** | [Deployment](https://github.com/Jivaansh-Yadav/lambda-prep/wiki/Deployment) | Cloudflare Pages preset, D1 bindings, env vars, wrangler |
| **Frontend** | [Frontend Handbook](https://github.com/Jivaansh-Yadav/lambda-prep/wiki/Frontend) | Routes, mobile header cleanup, instant class filters, 200ms hover popout, `/offline` redesign, DevTools console |
| **Frontend** | [Resource Search](https://github.com/Jivaansh-Yadav/lambda-prep/wiki/Resource-Search) | `/resources` Fuse.js search syntax, facets, parallel shard loading, and mobile filter sheet |
| **Frontend** | [PDF Viewer & Offline Cache](https://github.com/Jivaansh-Yadav/lambda-prep/wiki/PDF-Viewer-and-Offline-Cache) | Byte-range streaming, full-file Offline Cache badge, 7-day TTL, 429 retries + Drive fallback, ink layer |
| **Frontend** | [Bookmarks & Student QoL](https://github.com/Jivaansh-Yadav/lambda-prep/wiki/Bookmarks-and-Student-QoL) | `/bookmarks`, IndexedDB mirror, share links, Report an issue, Timetables |
| **Frontend** | [SEO & Short Links](https://github.com/Jivaansh-Yadav/lambda-prep/wiki/SEO-and-Short-Links) | Canonical URL, sitemap route, OG assets, `/drive` & `/github` |
| **Integrations** | [Integrations Handbook](https://github.com/Jivaansh-Yadav/lambda-prep/wiki/Integrations) | Google Drive dual auth, Cloudflare (Pages/D1/GraphQL/RUM), GitHub Actions, Doxxmarks, Web APIs |
| **Integrations** | [Admin Sync & Cross-Sync](https://github.com/Jivaansh-Yadav/lambda-prep/wiki/Admin-Sync-and-Cross-Sync) | 3-section UI, hover portal popovers, live Drive tree, OAuth & 404 fix, streaming RFC 1321 MD5, `<Lambda Prep>/sync/` dated artifacts & auto-save, Cross-Sync diff |
| **Integrations** | [Resource Pipeline](https://github.com/Jivaansh-Yadav/lambda-prep/wiki/Resource-Pipeline) | Crawl/transform/shard workflow and CI guardrails |
| **Integrations** | [Doxxmarks & Revision Notes](https://github.com/Jivaansh-Yadav/lambda-prep/wiki/Doxxmarks-and-Revision-Notes) | Outbound hand-off, class translation, and UTM attribution |
| **Ops & Legacy** | [Operations Runbook](https://github.com/Jivaansh-Yadav/lambda-prep/wiki/Operations-Runbook) | Weekly/on-demand refresh, troubleshooting, D1 schema checks |
| **Ops & Legacy** | [Changelog & Legacy Decisions](https://github.com/Jivaansh-Yadav/lambda-prep/wiki/Changelog-and-Legacy-Decisions) | Complete backtracking ledger: every discarded legacy behavior, why, and what replaced it |
| **Ops & Legacy** | [Contributing](https://github.com/Jivaansh-Yadav/lambda-prep/wiki/Contributing) | Local setup, code style, testing conventions |

---

<div align="center">

<sub>Proprietary source. No licence is granted for reuse, redistribution or deployment.</sub>

</div>

<img src="https://capsule-render.vercel.app/api?type=waving&color=0:04070f,52:101c33,100:3b82f6&height=105&section=footer&reversal=true" alt="" width="100%">
