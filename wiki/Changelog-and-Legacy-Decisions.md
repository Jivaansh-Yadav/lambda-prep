# Changelog & Legacy Decisions

This page is the **backtracking ledger** for Lambda Prep: it records legacy behaviors that were removed or replaced, **why** they were removed (the exact bug or trade-off), **what** replaced them, and **where** the code lives today.

---

## PDF Viewer & Offline Cache

| Area | Legacy behavior (removed) | Why it was removed / changed | Current implementation | Key files |
| --- | --- | --- | --- | --- |
| **Offline Cache badge** | Reported `cacheSource = "browser"` whenever the initial `512 KiB` byte-range chunk hit `pdf-chunks-v1`. | Misleadingly displayed "Offline Cache" when only a partial slice was cached locally, causing broken expectations offline. | `cacheSource = "browser"` is emitted only when the full file is stored locally (`offline-pdfs-v1` or `progressiveDone === true`); partial chunks preserve speed while showing their stored `hit`/`miss` origin. | `src/lib/pdf-range-transport.ts`, `src/components/lambda-prep/pdf-reader.tsx` |
| **Offline & chunk retention** | Stored entries in `offline-pdfs-v1` and `pdf-chunks-v1` indefinitely (or with a short uniform TTL). | Stale chunks accumulated while explicit offline saves needed longer survival across exam prep weeks. | Explicit saves in `offline-pdfs-v1` enforce a **30-day TTL** (`OFFLINE_PDF_TTL_MS`), while byte-range/recent full PDFs in `pdf-chunks-v1` enforce a **7-day TTL** (`PDF_CHUNK_CACHE_TTL_MS`). | `src/lib/offline-pdf-store.ts`, `src/lib/pdf-cache-api.ts` |
| **HTTP 429 / 503 handling** | Inner fetch loop fired an immediate back-to-back retry on `429`/`503`, and the reader stopped at a dead-end error screen (*"This PDF is temporarily busy on Google Drive"*). | Doubled quota bursts against Drive's ~1,000 req/100s limit and left students completely unable to view papers during spikes. | Rethrows `429`/`503` immediately inside `pdf-range-transport.ts` (1 request per attempt). `pdf-reader.tsx` performs **3 paused retries (3s countdown window)** → heavy-load info banner + Google Drive preview `<iframe>`. | `src/lib/pdf-range-transport.ts`, `src/components/lambda-prep/pdf-reader.tsx` |
| **Fallback banner overlap** | Initial fallback wrapper used generic Tailwind flex classes inside `.content-sandbox-frame`. | Global rule `.content-sandbox-frame iframe { position: absolute; inset: 0; }` stretched the Drive iframe right over the heavy-load info banner, hiding the message and buttons. | Reused `.pdf-fallback-wrap` (relative flex iframe) and added `.pdf-reader-viewport.is-fallback { overflow: hidden; padding: 0; scrollbar-gutter: auto; }` so the banner sits cleanly above a flush iframe with dark-mode invert support. | `src/components/lambda-prep/pdf-reader.tsx`, `src/styles.css` |
| **Taper pen & fast strokes** | Mild width range on taper pen; fast strokes waited for a queued `requestAnimationFrame` that could miss painting until the next stroke. | Strokes disappeared immediately after quick pen flicks and lacked natural expressive stroke-width contrast. | Increased Excalidraw-style velocity/pressure width contrast, added `pendingStrokesRef`, cancelled stale rAF callbacks, drained `getCoalescedEvents()`, and appended the final `pointerup` point synchronously. | `src/lib/pdf-viewer.ts`, `src/components/lambda-prep/pdf-ink-layer.tsx` |
| **PDF loading screen** | Bare shimmer lambda ghost with minimal status text. | Cold Drive fetches felt empty and missed opportunities to share revision habits and Doxxmarks links. | Added randomized curved-edge study tips, Doxxmarks reminders (tracked CTA), and subject-related puns/jokes above the lambda ghost. | `src/lib/pdf-study-tips.ts`, `src/components/lambda-prep/pdf-reader.tsx` |

---

## Routing, Search, Admin & Bundle Stability

| Area | Legacy behavior (removed) | Why it was removed / changed | Current implementation | Key files |
| --- | --- | --- | --- | --- |
| **`/admin` client-bundle crash** | `getAdminSiteEngagement` lived inside `src/lib/engagement-server.ts` alongside server-only helpers. | Bundling pulled `node:async_hooks` into the client bundle and crashed `/admin`. | Extracted `getAdminSiteEngagement` into pure `createServerFn` module `src/lib/admin-engagement-server.ts`. | `src/lib/admin-engagement-server.ts`, `src/lib/engagement-server.ts`, `src/routes/admin.tsx` |
| **Root error boundary i18n crash** | `ErrorComponent` and `NotFoundComponent` called `useI18n()` unconditionally. | If an error threw outside `I18nProvider`, the fallback crashed with *"useI18n must be used within I18nProvider"*. | Added `useOptionalI18n()` with safe English fallback strings so error and 404 screens always render. | `src/lib/i18n.tsx`, `src/routes/__root.tsx` |
| **Home → `/resources` stale-chunk flash** | Sequential/unretried dynamic shard imports; service worker could cache HTML fallback under `.js`/`.css` paths after deploys. | Deploy hash rotation caused `TypeError: error loading dynamically imported module` flashes and slow search startup. | Added `importWithRetry`, bounded parallel batches (`SHARD_CONCURRENCY = 6`), `Promise.allSettled` partial-shard resilience (never caches partial failures), one-time `vite:preloadError` auto-reload guard, and SW guard preventing HTML caching under asset extensions. | `src/lib/resources-data.ts`, `src/routes/resources.index.tsx`, `src/routes/__root.tsx`, `public/sw.js` |
| **Continue studying strip** | Compact single-row mini cards on Home and Class Hubs. | Hard to scan and easy to miss on desktop viewports. | Enlarged responsive 3-column card grid with clearer spacing and typography. | `src/components/lambda-prep/continue-studying-strip.tsx` |
| **Below-the-fold hero logo** | Eagerly loaded `BRAND_MARK` below the fold on `/`. | Competed with above-the-fold LCP image bandwidth. | Added `loading="lazy" decoding="async"` on the below-the-fold mark. | `src/routes/index.tsx` |

---

## Developer Console & Diagnostics

| Area | Legacy behavior (removed) | Why it was removed / changed | Current implementation | Key files |
| --- | --- | --- | --- | --- |
| **Browser console output** | Raw `console.warn` stack traces on expected 429 fallbacks and silent background housekeeping / SW registration. | Made expected fallbacks look like crashes while hiding useful cache/TTL state from developers. | Added styled `λ <scope>` console milestones (`boot`, `sw`, `cache`, `offline`, `search`, `pdf`), `onceKey` deduplication for React StrictMode, `formatFileSize(0) ?? "0 B"` guard, and `await __lambdaStatus()` live runtime inspector. | `src/lib/dev-console.ts`, `src/routes/__root.tsx`, `src/lib/pdf-cache-api.ts`, `src/lib/resources-data.ts`, `src/components/lambda-prep/pdf-reader.tsx` |

---

## Admin Sync, Cross-Sync & OAuth

| Area | Legacy behavior (removed) | Why it was removed / changed | Current implementation | Key files |
| :--- | :--- | :--- | :--- | :--- |
| **Admin Sync folder tree** | Built folder tree from committed static JSON datasets (`src/data/`). | Newly uploaded Drive files were invisible, folder structure drifted from live Drive, and deleted files lingered until the next weekly CI crawl. | Live Google Drive tree fetched directly via `getAdminDriveSyncRoot()` & `listAdminDriveSyncChildren()` with zero static catalog fallback and auto-select BFS crawling (`crawlSubtreeLive`). | `src/lib/resource-sync.ts`, `src/lib/admin-server.ts`, `src/components/lambda-prep/admin-analytics/sync-resources-panel.tsx` |
| **Admin Sync HTTP 404 failures** | `buildSyncFileDownloadUrl()` only routed `source === "extra"` to `/api/admin/sync-download`; live Drive files (`source: "community"`) hit public `/api/resources/download`. | Public `/api/resources/download` returned `HTTP 404` for unindexed live Drive uploads and Drive shortcut targets whose `parents` sat outside `config.folderId`. | Routes **all** admin sync downloads through passcode-gated `/api/admin/sync-download?id=...&v=...`, preserves upstream `429`/`503` for backoff retries (`1.5s`, `3s`), and returns `422` for native Workspace docs. | `src/lib/browser-folder-sync.ts`, `src/lib/admin-sync-download-server.ts` |
| **Service-account-only admin Drive auth** | Admin folder listing, extra link scans, and sync downloads used the read-only service account exclusively. | Hit permission/visibility gaps on private/new folders and shortcuts compared to the configured OAuth account. | All admin Drive operations pass `preferOAuth = true` (Client ID + Secret + Refresh Token), with `oauthTokenCache` keyed by ``${clientId}\|${refreshToken.slice(-16)}`` and cleared on refresh failure. Public routes keep `drive.readonly` service account. | `src/lib/drive-integration-server.ts`, `src/lib/admin-server.ts`, `src/lib/admin-sync-download-server.ts` |
| **Manifest & metadata placement** | Saved `md5-index.json` flat at the selected root folder with no historical snapshots. | Separated manifests from `ICSE`/`ISC` and overwrote previous MD5/log history on each run. | `resolveLambdaPrepBase()` targets `<Lambda Prep>/sync/` (`SYNC_ARTIFACT_DIRNAME = "sync"`) beside `ICSE` & `ISC`, writing both latest (`md5-index.json`, `local-md5-index.json`, `sync-log.txt`) and dated snapshots (`*-YYYY-MM-DD_HH-mm-ss.*`) for backtracing (with legacy root read fallback). | `src/lib/cross-sync.ts`, `src/lib/browser-folder-sync.ts` |
| **End-only writes & untracked partial syncs** | Flushed `md5-index.json` and logs only when a sync finished or stopped cleanly. | Long multi-hundred-file runs risked losing MD5 records and progress logs if interrupted early. | Serialized checkpoint auto-save writes MD5 indices + logs at run start, after Phase 1 scan, **every 15 files or 15 seconds** mid-sync (with live `Md5Hasher` chunk updates), before/after Phase 3 cleanup, and on Pause/Cancel/Error/Finish. | `src/lib/browser-folder-sync.ts` |
| **No real local MD5 verification / cross-sync** | Trusted filename/size or empty-array scope fallbacks (`[]` vs loaded prefixes) without real disk MD5 verification. | Silently missed corrupted PDFs and risked treating unexpanded folders' local files as extra. | Streaming RFC 1321 MD5 (`Md5Hasher`, `computeBlobMd5Hex` + `FileReader` fallback), `computeCrossSyncDiff()`, explicit `ScopedCleanupPlan` (`all`/`prefixes`/`none`), `local-md5-index.json`, and safe empty-parent pruning. | `src/lib/md5-hash.ts`, `src/lib/cross-sync.ts`, `src/lib/resource-sync.ts`, `src/lib/browser-folder-sync.ts` |
| **Truncated in-memory sync logs** | Kept only the newest ~60 log lines in React state with no file export. | Long syncs (1,000+ files) discarded early errors and left zero audit trail after refresh. | Full chronological `fullLog` formatted by `formatSyncLogText()`, auto-saved to `<Lambda Prep>/sync/sync-log.txt` (+ dated snapshot) periodically and on finish/stop, plus `.txt` / `.json` / `Save to sync/` toolbar buttons. | `src/lib/cross-sync.ts`, `src/lib/browser-folder-sync.ts`, `src/components/lambda-prep/admin-analytics/sync-resources-panel.tsx` |
| **Sync panel UI, `Custom…` cap & clipping `(i)` popovers** | Cluttered 6-block inline text walls, broken `"Custom…"` speed cap reveal, unguarded busy buttons, and click-only inline `InfoHint` popovers clipping outside the viewport. | Confused the admin workflow, hid custom KB/s input when selected, and cut off `(i)` popovers along right/mobile edges. | Clean **3-section layout** (`1. Cloud Drive`, `2. Local Folder`, `3. Cross-Sync`), `customSpeedMode` fix, `isBusy` button guards, and **hover-triggered (`i`) portal popovers** (`createPortal` to `document.body`) clamped inside the viewport. | `src/components/lambda-prep/admin-analytics/sync-resources-panel.tsx` |

---

## Frontend UX, Search, Hover Popout & Mobile Header

| Area | Legacy behavior (removed) | Why it was removed / changed | Current implementation | Key files |
| :--- | :--- | :--- | :--- | :--- |
| **Card hover popout target** | Hovering triggered popout behavior on the embedded PDF viewer area instead of only list cards (and took 200ms). | Distracted from reading and felt sluggish when scanning lists. | Portal-based **25ms** desktop hover popout (`pdf-card-hover-preview.tsx`) bound exclusively to `[data-pdf-preview-id]` cards across search results, resource lists, subject hub folders, Continue studying, Bookmarks, and Offline Library, with 5-minute TTL cached views/comments/ratings. | `src/components/lambda-prep/pdf-card-hover-preview.tsx`, `src/lib/pdf-hover-preview.ts` |
| **Global search class selection** | Class filtering was buried inside the Filters drawer (`facets.classes` mismatch caused clunky discovery). | Students almost always know their class (`ICSE 9`–`ISC 12`) first and wanted one-tap filtering before category chips. | Instant class filter chips placed directly before preset category filters (`Prelims`, `PYQs`, `Sample / SQP`, `Solutions`, `Notes`, `CFQs`, `Syllabus`). | `src/routes/resources.index.tsx`, `src/components/lambda-prep/advanced-search-bar.tsx` |
| **Offline Library UI (`/offline`)** | Bare utility list with inconsistent card styling compared to the main site. | Felt disconnected from Lambda Prep's visual language and lacked hover preview / quick search. | Redesigned `/offline` with **30-day saved** & **7-day recently studied** sections, matching site cards, search input, live online/offline status, total storage used, expiry countdowns, PDF + image reader support, and hover popout support. | `src/routes/offline.tsx` |
| **Mobile header (`<= 800px`)** | Showed a 3-bar hamburger menu button, wide text Contribute button, and tucked the theme toggle away. | Wasted horizontal space on narrow phones and buried the theme toggle. | Removed the 3-bar hamburger menu on mobile (`<= 800px`), reduced Contribute to a circular icon badge, and placed the theme toggle directly at the top-right corner. Fixed Tailwind v4 `@layer` cascade conflict without brittle `!important` overrides. | `src/components/lambda-prep/shell.tsx`, `src/styles.css` |

---

## Earlier Major Migrations (Summary)

- **Server-buffered `/contribute` uploads → Direct browser-to-Drive resumable uploads:** Eliminated Worker memory pressure and double-transfers (`src/lib/contribute-upload-client.ts`, `src/lib/contribute-server.ts`).
- **Nested 600 px search scroller → Window-scrolled virtualisation:** Replaced the wheel-trapping inner scroll box with `useWindowVirtualizer` above 60 hits in `VirtualFileGrid` (`src/routes/resources.index.tsx`).
- **Sticky search toolbar with `backdrop-filter` → Normal-flow scrolling toolbar:** Removed pinning on `/resources` because the `backdrop-filter` containing block misplaced the fixed mobile filter sheet.
- **Unindexed `localStorage`-only bookmarks → Dual-layer `localStorage` + IndexedDB mirror (`lambda-prep-study-db`):** Added live persistence checks and hash-based zero-backend share links.
- **Separate PDF/search datasets → Per-subject code-split shards:** Prevents ISC 12 visitors from downloading ICSE 9's catalogue (see [Resource-Pipeline](Resource-Pipeline)).



---

## Dec 2026 — SW v2, D1 Schema v4, Frosted Tour & Elastic Footer

| Area | Legacy behavior | Issue | Current solution |
| :--- | :--- | :--- | :--- |
| **Service Worker caching** | Stale-while-revalidate (`lambda-prep-static-v1`) on app `.css`/`.js`/`.mjs` | Served old CSS/JS against fresh SSR HTML, breaking header hiding, streak badge, PiP, and scratchpad styles | Bumped caches to `v2` and switched non-`/pdfjs/` `.css`/`.js`/`.mjs` to **NetworkFirst** |
| **Streak badge hydration** | Initialized React state directly from `localStorage` | Triggered React hydration mismatch (`1` vs `0`) on every page load | Initializes to `EMPTY_STUDY_COMPANION` and hydrates in `useEffect` |
| **In-site PDF PiP** | Restrictive `sandbox` attribute + iframe swallowing pointer drags | Broke embedded Drive preview drag/resize reliability | Removed `sandbox` (matching main viewer) and set `pointerEvents: 'none'` during active drag/resize |
| **Continue Reading arrow** | Redirect icon always visible | Visual noise at rest | Hidden by default; revealed only on hover/focus (`group-hover:opacity-100`) |
| **Onboarding Tour** | Nested solid boxes, meta/dev phrasing, heavy text Next button | Cluttered and text-heavy for new students | Frosted glass (`blur(10px)` backdrop, `blur(22px)` translucent card), crisp student-focused copy, circular arrow-only Next button |
| **Footer Closing Statement** | Static edge above docked statement | No tactile dismiss/cover affordance | Elastic pull gesture on `.site-content` (`cubic-bezier(0.34, 1.48, 0.64, 1)` snap-back; strong downward pull covers the success card) |
| **D1 Quota & Analytics** | 9 unused secondary indexes, inverted `(day, class_slug)` trending index, no bot/tab view dedupe, no live D1 quota panel | Hit 99% daily `rows_written` cap and 1.2M `rows_read` on 530 trending queries | Schema v4 → v5 (`scripts/d1-optimize.sql`), bot/session view dedupe, 2m idle reading pause, lightweight time-only flushes, and GraphQL D1 Usage panel |

---

## Late Dec 2026 — Schema v6, Flicky-Talkie, Admin Copilot & Student Inbox

| Area | Legacy behavior | Issue | Current solution |
| :--- | :--- | :--- | :--- |
| **AI tutoring & admin copilot** | No built-in AI assistant; prompt errors used generic wording and chat drawer toggled awkwardly on phones | Students lacked instant doubt help & admins manually searched logs/docs; mobile toggle vanished after opening and AI cooldown blocked fast follow-ups | Added `/flicky-talkie`, Fliky AI tab, & Admin Copilot (`ai-chat-server.ts`) with **zero cooldown**, verbatim **HTTP status panic bubbles** (`429 429`, `502 502`, `503 503`), responsive **Gemini-style slide-out drawer**, full **ICSE/ISC 2027 schedule** + full `schema.sql` RAG, and **doodle/GRR suppression** on admin & mobile headers |
| **Prompt & inbox telemetry** | No student prompt analytics or personal user notification delivery for contributions, team messages, or issue reports | Admins couldn't see Flicky usage trends, and students received no feedback when submissions/reports were reviewed | **Schema v6** (`schema.sql` + `scripts/d1-migrate-v6.mjs` — 27 tables, 15 lean indexes): added `flicky_student_prompts` (user ID, prompt text, text-only attachment signaller) + `user_id` & admin reply columns feeding Fliky's **New** notifications inbox |
| **New Year 2027 & Timetable timing** | Hourly repeat suppression & stale/misaligned cutoff window | Risked annoying returning students or missing early January visitors | Updated NY 2027 popup to **Jan 1–3, 2027 IST (once per user)** and switched Fliky Exam tab to weekly next-paper visibility |
| **Bookmarks Progress Collections** | Only custom labels shown on `/bookmarks`; eager full-shard load ran whenever checklist wasn't empty | Progressed papers (`Will do` / `In progress` / `Done`) weren't browsable together and `/bookmarks` loaded full shards eagerly | Added **Progress Collections** + expandable inline hover stats cards on `/bookmarks` and skipped full-corpus shard fetches unless unbookmarked checklist items exist |
| **Hardening & Resource rows** | File rows in `admin-manage-resources.tsx` called `window.open`; raw `Map` limiters in `contribute-server.ts` / `contact-server.ts`; unescaped timers | Violated no-`window.open` policy and left unbounded IP maps / minor timer leaks | Switched file links to semantic `<a>` tags, replaced raw IP maps with bounded `RateLimiter`, added unmount timer cleanup & `Escape` rename cancel, and fixed dark-mode WCAG contrast on timetable badges |
