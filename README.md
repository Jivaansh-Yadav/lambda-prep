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
<img src="https://img.shields.io/badge/Tests-500%20passing-10b981?style=flat-square&logo=vitest&logoColor=white&labelColor=04070f" alt="500 tests passing" />
<img src="https://img.shields.io/badge/Schema-v7-8b5cf6?style=flat-square&labelColor=04070f" alt="Schema version 7" />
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

- **Dedicated Bookmarks & Progress Collections Hub (`/bookmarks`)** — Zero-account bookmarks manager accessible from the header icon button (with live count badge) and **My bookmarks** in *Continue studying*. Organize files under custom labels, track **Progress Collections** (`Will do`, `In progress`, `Done`) synced across resource viewers, inspect inline stats cards on hover, search across everything, rename/delete labels, and import/export via URL hash links or JSON backups.
- **Persistent Dual-Layer Storage** — Bookmarks mirror between versioned `localStorage` and **IndexedDB** (`lambda-prep-study-db`), automatically re-verify `navigator.storage.persisted()` and `permissions` on load/focus/visibility change, display live `localStorage` / `IndexedDB` health with a manual sync button, and offer one-click persistent-storage requests.
- **Zero-Backend Share Links** — Share one label (`#study-list=...`) or every label (`#bookmarks=...`) with a built-in **Copy** button. Payloads are URL-safe base64 JSON in the URL hash — nothing touches the server, and recipients merge a copy directly into their own browser.
- **Fliky-Talkie AI Study Companion (`/fliky-talkie`, `/fliky-talkie/pdf` & Fliky Dock)** — Streaming ICSE & ISC study mascot (`stream: true` with 30s student timeout, 30-min quick-notes answer cache, and in-Worker per-user rate limits on `/api/ai/flicky-stream`) aligned to the home-page container width (`1320px`). Grounded in the live catalogue, **official text-only CISCE PDFs** (auto-searched only for real academic queries — skipped for greetings & UI toggles), **exact Doxxmarks Class 9–12 topic deep links**, and priority-ordered **SearXNG** web search (`shrt.win` first). Features 28 prompt starters (including direct site-control/navigation prompts), **button-styled chat links**, interactive GenUI **Quiz**, **Flashcard**, and **UI Action** cards (strict route allowlist; never auto-navigates on PDF-generator replies), **lazy client-side Pyodide PDF generation** cached locally for **30 days** (`fliky-generated-pdfs-v1`) with a minimal canvas preview popup and private `/fliky-talkie/pdf` library/viewer (zero public analytics), **sanitized Mermaid + pure-React SVG flowchart fallback**, KaTeX math, multi-file drag-and-drop/paste, dual `localStorage` + IndexedDB chat history, and optional handwritten doodles.
- **Fliky Companion, Crawl Updates Popup & New Year 2027 Popup** — Unified floating **Fliky** button opening a taller **Talkie** panel (`396px`) and three shorter equal-height utility tabs (`292px` each): **Exam** (both **ICSE** and **ISC** live countdown timers with enlarged bold flip digits, crisp contrast, and merged personalized timetable buttons, plus daily study goal bar), **Focus** (Pomodoro flip timer with `25/5`, `50/10`, `15/3`, plus a saved **Custom** focus/break preset using compact `+`/`−` digit steppers), and **New** (**last two Drive crawl update batches** grouped by IST date from static JSON shards — clicking **View all** or **Browse all crawl updates** opens the scrollable **Drive Crawl Updates popup** covering up to 6 recent crawl batches with full file lists, IST date & time labels, batch filter tabs, and search — **plus cached personal status notifications** for contribution decisions, contact-message replies, and issue report updates), plus the New Year 2027 popup (shown once per user Jan 1–3 IST with Doxxmarks quiz-mode UTM CTA).
- **2027 Exam Timetables & Handmade Pastel Wall Poster (`/timetables`)** — Official ICSE 2027 & ISC 2027 CISCE schedules with mandatory subject selection until saved, inline timetable badges in Resources for `icse-10` and `isc-12`, exact dotted `a.m.` / `p.m.` IST time parsing across countdowns and `.ics` exports, theme-aware high-contrast gap-day badges (`≤2d` tight, `3d` caution, `4+d` normal), icon-only hover-expanding action buttons, and a printable handmade pastel A4 poster PDF (`ICSE Boards 2027 - Personalized Timetable.pdf`) featuring Fliky + motivational quote and mixed `Monday Feelings` / `DM Sans` typography.
- **30-Day Offline Library (`/offline`), Larger Reading Type & Resilient PDF Reader** — Full PDFs saved offline stay available for **30 days** (`offline-pdfs-v1`), alongside a **Recently studied** section holding full cached PDFs for **7 days** (never partial byte chunks). Both `/bookmarks` and `/offline` use larger, easier-to-read typography, and top 3 streak leaderboard rows feature subtle **gold, silver, and bronze** gradient glows. Includes a blurred, slightly darkened **Lambda (λ) ghost-shine route loading screen** between pages, dedicated offline banner & toast when disconnected, adaptive byte-range streaming (`pdf-range-transport.ts`), 3×3s paused retries on `429`/`503` + Google Drive preview fallback, Excalidraw-style taper pen, floating scratchpad, PiP mini player, circular gradient status toggles (`Will do`, `In progress`, `Done`) with pop animations, and subtle pop/sweep UI sounds.
- **Inline “Report an issue” & Personal Replies** — Flag broken links, wrong papers, typos, or missing pages right from the resource viewer with the Drive file ID and personal browser ID attached; status updates and admin notes appear directly inside Fliky's **New** notifications inbox.
- **Fast Search, Bundled Watch RPC & DevTools Diagnostics** — Global Fuse.js filename search (`/resources`) with instant class chips, Editor's Choice promotion for root Prelim/Sample paper folders, bounded parallel retryable shard loading (`SHARD_CONCURRENCY = 6`), virtualised grids (`@tanstack/react-virtual`), snappy low-scale desktop card hover previews powered by a **single bundled `getResourceWatchBundle` RPC** (views, ratings, shares, bookmarks, and comments in 1 request), `localStorage`-cached Fliky status & notifications, mouse-trackable card spotlight shine, dark-mode PDF invert toggle, ratings, views, shares, comments, trending strips, brand-styled QR codes, bilingual UI (`en-US`, `zh-CN`), and configurable **short / verbose DevTools diagnostics** (`await __lambdaStatus()`, `window.__lambdaDebug`) with automatic secret redaction.

### For Admin (`/admin`)

- **Passcode-Gated Workspace** — Verified server-side via `requirePasscode()` and HMAC-signed HttpOnly session cookie (`noindex, nofollow`).
- **Executive Overview + Reports Card** — Hero trend curve, 5 KPI tiles with **period-over-period deltas**, live **anomaly & alert highlights** (bounce spikes, traffic dips, open reports, D1 write usage, schema drift), most-studied files, audience snapshot, latest commit card, and a dedicated **Reports** card showing recent file reports.
- **Admin Fliky AI Copilot & Flicky Prompts Analytics** — Dedicated **Fliky (Admin Mode)** workspace grounded in `README.md`, `AGENTS.md`, full `schema.sql` (v6), all `wiki/` docs, hybrid **Repomix XML** source context, and live analytics (including **Fliky-Talkie Student Prompts** per-user logs). Admin AI runs with **no 45s timeout**, and the executive **AI Analytics Brief** caches server-side for **5 minutes**.
- **Deep Analytics (`Summary` & `Detailed`)** — Combines Cloudflare Edge GraphQL, Cloudflare Web Analytics (RUM), D1 engagement rollups, campaign attribution, Doxxmarks exits, Flicky student prompt usage, and **Class × Subject** breakdown charts/tables/matrix.
- **Granular Time Ranges** — `24h` (default), `today`, `7d`, `14d`, `30d`, `90d`, `365d`, `all`, plus a **More** submenu with `30m`, `1h`, `6h`, `12h`, and **Custom range…**. Rolling `24h`/sub-day windows read true hourly D1 buckets while `today` stays strictly pinned to `00:00 IST`.
- **Admin Inbox Badges, Review Notes & Direct Student Replies** — Live unread/pending count badges (plus pulsing dot) across **Contributions**, **Messages**, and **Reports**, with optional review notes / direct replies pushed back to the student's Fliky inbox.
- **D1 Schema v6 & DB-First Cloudflare Integration** — Audited from live 24h D1 insights and extended for student prompt analytics & in-app notifications (**27 tables, 15 lean indexes**): embedded cleanup of 11 legacy/suboptimal indexes in `schema.sql`, `(class_slug, subject, day)` trending index (fixes **1.98M rows read/24h**), `(destination, created_at DESC, entry)` on `outbound_clicks`, 60–120s Worker caches on trending/ratings, extended active-session checkpoint backoff, immutable conflict columns, 5-min integration caches, and DB-first `cloudflare_integration` precedence.
- **Live Cloudflare D1 Quota & Category Breakdown** — Passcode-gated `getAdminD1Usage` queries Cloudflare GraphQL (`d1AnalyticsAdaptiveGroups` + `d1QueriesAdaptiveGroups`), cached 5 min in Worker memory (**0 extra D1 writes**), displaying dual UTC `rows_written / 100,000` & `rows_read / 5,000,000` gauges, reset countdown, and sortable category attribution in Deep Analytics & Overview alerts.
- **Complete Client-Side Exports (PDF / Markdown / CSV)** — Branded PDF reports with the Lambda Prep SVG logo, cover KPI summary, dynamic 2-column index with real page numbers, native vector bar charts, every sorting expanded in full, export timestamp, and `Page X of Y` footers.
- **Command Palette (`Cmd/Ctrl + K`) & Keyboard Shortcuts** — Jump straight to tabs (`1`–`9`), timeframes, folders, or search; use `/`, `Esc`, and arrow keys inside tables and review queues.
- **Logs & Debug Console (`/admin?section=logs`, shortcut `9`)** — Dedicated diagnostics tab displaying the in-memory redacted verbose log buffer (zero D1 reads/writes), console on/off toggle, **Short / Verbose** mode switch, timestamps/metadata/debug toggles, per-scope filters, search, copy, and clear controls.
- **Live Google Drive Sync & Cross-Sync (`/admin → Sync resources`)** — Clean 3-section panel (**1. Cloud Drive**, **2. Local Folder**, **3. Cross-Sync**) with viewport-clamped **hover `i` info popovers**. Fetches the **live** Drive folder tree (zero static catalog), authenticates via **OAuth 2.0 Client/Secret/Refresh Token** through `/api/admin/sync-download` (eliminating `404`s on new uploads and shortcuts), verifies local files using a pure streaming **RFC 1321 MD5** hasher, periodically auto-saves `md5-index.json`, `local-md5-index.json`, and `sync-log.txt` plus timestamped snapshots (`*-YYYY-MM-DD_HH-mm-ss.*`) inside `<Lambda Prep>/sync/` beside `ICSE`/`ISC`, diffs Drive vs Local, and safely prunes extra files.
- **Pipeline Tracker, Diff Viewer & Schema Guard** — Trigger and monitor GitHub Actions step-by-step by `[Category]`, inspect added/renamed/removed files between runs, and get automatic alerts when D1 lags behind expected schema version (`v6`).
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
| `/bookmarks` | Dedicated bookmarks, labels & Progress Collections hub (manage, search, share, copy, backup, import) |
| `/offline` | Offline Library for 30-day saved offline PDFs and 7-day recently studied full PDFs with search & expiry countdowns |
| `/timetables` · `/timetables/$examSlug` | Exam schedules & countdown planners (`icse-2027`, `isc-2027`) |
| `/fliky-talkie` | Dedicated Fliky-Talkie AI study tutor workspace (multi-file attachments, Pyodide PDFs, quizzes, flashcards, Mermaid/React flowcharts, CISCE & Doxxmarks citations) |
| `/contribute` | Student submission form (Drive link or direct upload) |
| `/admin` | Passcode-gated dashboard (`overview`, `analytics`, `ai-chat`, `stats`, `manage` + live Sync/Cross-Sync, `contributions`, `messages`, `issues`/Reports, `logs`/Debug) |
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
| **Quality** | Vitest (81 suites, 500 tests) · ESLint · Prettier |

---

## Recent Changes & Legacy Replacements

Full backtracking history (what was removed, why, and which files changed) lives in **[Changelog & Legacy Decisions](https://github.com/Jivaansh-Yadav/lambda-prep/wiki/Changelog-and-Legacy-Decisions)**.

| Area | Legacy behavior removed | Why | Current solution |
| :--- | :--- | :--- | :--- |
| **Offline Cache badge** | Shown on partial `512 KiB` chunk cache hits | Misled users into thinking the full PDF was saved offline | Shown **only** for full-file offline storage (`offline-pdfs-v1` or `progressiveDone === true`) |
| **Offline / chunk TTL** | Cached forever (or uniform 7-day expiry) | Stale chunks piled up while explicit offline saves needed longer survival | **30-day TTL** for explicitly saved PDFs (`offline-pdfs-v1`) and **7-day TTL** for recently studied full PDFs (`pdf-chunks-v1`) |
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
| **SW asset mismatch** | Stale-while-revalidate `v1` served old CSS/JS with new SSR HTML | Broke responsive header hiding, overlays, and streak styling after deploys | Bumped caches to `v2` and switched app `.css`/`.js`/`.mjs` to **NetworkFirst** |
| **D1 write/read quota** | 9 redundant secondary indexes, inverted `(day, class_slug)` trending index, no bot/tab view dedupe, idle PDF timers | Hit 99% daily `rows_written` cap and 1.2M `rows_read` on 530 trending queries | **Schema v4** (`scripts/d1-optimize.sql`), `(class_slug, day)` index, no `DO UPDATE` metadata churn, bot guard, `sessionStorage` view dedupe, 2m idle timer pause, lightweight time-only flushes, live CF GraphQL D1 Usage panel |
| **Onboarding Tour & Footer** | Heavy nested boxes, verbose meta text, text Next button; static footer border | Felt cluttered/text-heavy for new students | Frosted glass blur (`blur(10px)` backdrop, `blur(22px)` card), concise student copy, circular arrow-only Next button, and elastic pull/cover gesture on `/` footer |
| **Admin Passcode (Android)** | Plain password reveal during typing on mobile keyboards | Exposed typed passcode characters on Android | `-webkit-text-security: disc` Android-safe masking class `.lp-passcode-masked` |
| **Resource Watch & Fliky RPC bursts** | 4 separate RPCs on file open, 3 on hover preview, uncached Fliky status on `/fliky-talkie` & uncached notifications in Fliky | Burned extra Pages Functions invocations on every card hover, file open, and tab switch | Single bundled **`getResourceWatchBundle`** RPC + `localStorage` caching for Fliky status (15 min) & student notifications (10 min) |
| **Fliky PDF-gen auto-navigation** | Auto-executed `navigate` actions with broad route prefix checks | PDF-generation replies or hallucinated paths redirected students to 404 pages | Strict exact/class-slug route allowlist (`ai-genui.ts`) + **no auto-execution** of `navigate` actions in `ai-chat-panel.tsx` |
| **Route flash & compact utility pages** | Brief flash/refresh feel on route change; small text on `/bookmarks` & `/offline`; Continue Studying shown inside class viewer | Felt abrupt during chunk loads and cramped on desktop reading views | Blurred, darkened **Lambda (λ) ghost-shine `RouteLoadingOverlay`**, enlarged `/bookmarks` & `/offline` type scale, removed Continue Studying from class viewer, added `icse-10`/`isc-12` timetable badges in Resources |
| **Leaderboard & Debug Console** | Flat top-3 rows and fixed console verbosity | Top students lacked visual distinction; engineers couldn't toggle verbose logs safely | Subtle **gold/silver/bronze** podium glows, persistent **short/verbose console prefs** with secret redaction, and **`/admin?section=logs`** viewer |
| **Crawl updates popup** | "View all N files" linked generically to `/resources` | Students couldn't inspect the full list of newly crawled files with dates & times | Scrollable **`CrawlUpdatesModal`** powered by existing JSON shards (up to 6 IST crawl batches, per-file date & time, batch filter tabs, search, direct file links — 0 D1/function calls) |
| **Fliky polish & UX** | Small `14px` exam digits; library steps emitted on greetings/theme toggles; wide `/fliky-talkie` layout; plain inline links | Hard-to-read countdowns, unnecessary tool steps, inconsistent page width | Enlarged bold exam timer digits (`21–24px`), casual/UI query skip guard, **28** prompt starters, **button-styled chat links**, home-matched `/fliky-talkie` width (`1320px`) |
| **Footer success banner lever** | Click toggled banner and dragged `.site-content` downward with `translate3d` | Accidental clicks scrolled/shifted the page and exposed blank/black space above | **Drag-only** clipped opaque **`.footer-statement-curtain`** strictly clamped to `[0, statementHeight]` with zero `.site-content` movement |

---

## Project Structure

```text
lambda-prep/
├── AGENTS.md                        # Engineering guide, D1 guardrails & verification commands
├── schema.sql                       # Complete Cloudflare D1 DDL (schema v6, 27 tables, 15 lean indexes)
├── wrangler.toml                    # Cloudflare Pages + D1 binding (lambda-prep-db)
├── src/
│   ├── server.ts                    # SSR entry, short links, CSP & security headers
│   ├── routes/                      # index · bookmarks · offline · flicky-talkie · classes.* · resources.*
│   │                                # timetables.* · contribute · admin · sitemap[.]xml
│   ├── components/lambda-prep/      # Shell, PDF reader & ink layer, Flicky-Talkie, Fliky dock, hover popout, picker, modals
│   │   └── admin-analytics/         # Overview, Deep Analytics, Flicky Prompts, Admin AI Copilot, 3-section Sync panel
│   ├── lib/                         # db (D1) · schema-compat-server · ai-chat-server · ai-context-server · ai-admin-context-server
│   │                                # student-notifications-server · flicky-prompt-log · md5-hash · cross-sync · offline-pdf-store
│   │                                # dev-console · admin-engagement-server · admin-export · time-labels (IST)
│   └── data/                        # Generated JSON catalogues, manifests & resource-counts.json
├── scripts/                         # Drive crawler, transforms, shard splitter, d1-migrate-v6.mjs, d1-optimize.sql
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
npm run test           # Vitest (81 test files, 500 tests)
npm run lint           # ESLint correctness check
npm run format         # Prettier formatting (opt-in)
```

### Database & Environment Setup

Upgrade an existing D1 database safely to **Schema v7** (runs `PRAGMA table_info` + `ALTER TABLE` + `schema.sql` + version verification) or apply `schema.sql` to a fresh database:

```bash
# Upgrade existing database safely:
node scripts/d1-migrate-v7.mjs --remote

# Or bootstrap a fresh database directly:
npx wrangler d1 execute lambda-prep-db --remote --file=schema.sql
```

| Variable | Where | Purpose |
| :--- | :--- | :--- |
| `DB` (binding) | `wrangler.toml` / Pages | Cloudflare D1 binding (`lambda-prep-db`) |
| `ADMIN_PASSCODE` | Pages secret | Gates `/admin` and all admin server functions |
| `ADMIN_SESSION_SECRET` | Pages secret (optional) | HMAC signing key for admin session cookies (falls back to `ADMIN_PASSCODE`) |
| `NVIDIA_FLICKY_API_KEY` | Pages secret (optional) | Server-side NVIDIA NIM key powering student **Flicky-Talkie** chat |
| `NVIDIA_ADMIN_API_KEY` | Pages secret (optional) | Server-side NVIDIA NIM key powering **Admin Flicky** AI copilot & summaries |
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
| **Backend** | [Database](https://github.com/Jivaansh-Yadav/lambda-prep/wiki/Database) | Cloudflare D1 schema v6 (all 27 tables, 15 lean indexes), rollups, migrations, degraded mode |
| **Backend** | [D1 Optimization Report](https://github.com/Jivaansh-Yadav/lambda-prep/wiki/D1-Optimization-Report) | Live 24h D1 insights audit, root causes, index cleanup, Worker caches, projected savings |
| **Backend** | [Admin & Analytics](https://github.com/Jivaansh-Yadav/lambda-prep/wiki/Admin-and-Analytics) | Overview, unread inbox badges, Deep Analytics, Class × Subject matrix, PDF exports, workflow tracker |
| **Backend** | [Deployment](https://github.com/Jivaansh-Yadav/lambda-prep/wiki/Deployment) | Cloudflare Pages preset, D1 bindings, env vars, wrangler |
| **Frontend** | [Frontend Handbook](https://github.com/Jivaansh-Yadav/lambda-prep/wiki/Frontend) | Routes, mobile header cleanup, instant class filters, spotlight shine, hover popout, `/offline` redesign, DevTools console |
| **Frontend** | [Timetables & Fliky](https://github.com/Jivaansh-Yadav/lambda-prep/wiki/Timetables-and-Fliky) | ICSE/ISC 2027 timetables, exact CISCE time parsing, gap-day contrast, pastel PDF poster, Fliky locked panel, NY 2027 popup |
| **Frontend** | [Resource Search](https://github.com/Jivaansh-Yadav/lambda-prep/wiki/Resource-Search) | `/resources` Fuse.js search syntax, facets, parallel shard loading, and mobile filter sheet |
| **Frontend** | [PDF Viewer & Offline Cache](https://github.com/Jivaansh-Yadav/lambda-prep/wiki/PDF-Viewer-and-Offline-Cache) | Byte-range streaming, full-file Offline Cache badge, 30-day offline / 7-day recent TTL, 429 retries + Drive fallback, ink layer |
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
