# Frontend Handbook

Lambda Prep's frontend is built with **React 19**, **TanStack Start / Router**, **TypeScript 5.8**, and **Tailwind CSS 4** (CSS-first configuration inside `src/styles.css`). Every user-facing feature is designed for fast cold loads, responsive mobile ergonomics, offline resilience, and zero-account privacy.

> **Related pages:** [Resource Search](Resource-Search) · [PDF Viewer & Offline Cache](PDF-Viewer-and-Offline-Cache) · [Bookmarks & Student QoL](Bookmarks-and-Student-QoL) · [SEO & Short Links](SEO-and-Short-Links)

---

## 1. Route Map (`src/routes/`)

| Route file | URL | Purpose |
| :--- | :--- | :--- |
| `index.tsx` | `/` | Landing page — hero, metrics strip, Continue studying (3-column grid), class cards, FAQ |
| `classes.$classId.index.tsx` | `/classes/:classId` | Class hub (`icse-9`, `icse-10`, `isc-11`, `isc-12`), stream tabs, exam countdown badge |
| `classes.$classId.$subjectSlug.tsx` | `/classes/:classId/:subjectSlug` | Subject hub — folder grid, trending strip, ratings, deep-linked previews |
| `resources.index.tsx` | `/resources` | Global Fuse.js filename search with instant class filters, preset category chips, virtualised grid |
| `resources.cisce.tsx` | `/resources/cisce` | CISCE official board papers & circulars browser |
| `resources.community.tsx` | `/resources/community` | Community-contributed notes, worksheets & past papers browser |
| `bookmarks.tsx` | `/bookmarks` | Zero-account bookmarks, custom labels & **Progress Collections** (`Will do`, `In progress`, `Done`) hub (`localStorage` + IndexedDB mirror, hover stats, share links, backup) |
| `offline.tsx` | `/offline` | Offline Library — **30-day** saved offline PDFs + **7-day** recently studied full PDFs, search & expiry countdowns |
| `timetables.index.tsx` / `timetables.$examSlug.tsx` | `/timetables[/:examSlug]` | ICSE 2027 & ISC 2027 exam schedules and live countdown planners |
| `flicky-talkie.tsx` | `/flicky-talkie` | Dedicated Flicky-Talkie AI tutor with Gemini-style slide-out mobile sidebar, chat history, multi-file drag-and-drop & diagrams |
| `contribute.tsx` | `/contribute` | Student contribution form (direct browser-to-Drive resumable upload or Drive link) |
| `admin.tsx` | `/admin` | Passcode-gated workspace (`overview`, `analytics`, `ai-chat`, `stats`, `manage`, `contributions`, `messages`, `issues` / Reports, `logs` / Debug) |
| `sitemap[.]xml.ts` | `/sitemap.xml` | Dynamic XML sitemap generated from `SITE_URL` |

---

## 2. Layout Shell, Docked Footer & Mobile Header

`src/routes/__root.tsx` renders three layers:
1. **`.site-content`** (`z-index: 1`, opaque, `min-height: 100vh`) — `SkipToContent`, header, `#main-content`, and active route.
2. **`.site-footer-spacer`** — normal-flow spacer sized dynamically to `--site-footer-h` via `ResizeObserver`.
3. **`.site-footer-dock`** (`position: fixed; bottom: 0; z-index: 0`) — revealed cleanly behind the page at the bottom of scroll.

### Mobile Header Cleanup (`<= 800px`)

To keep the mobile top bar uncluttered and one-handed:
- The old **3-bar hamburger menu button** was removed at `<= 800px`.
- The **Contribute** button compacts to a clean **circular icon badge**.
- The **Theme toggle** sits cleanly at the **top-right corner** beside search and bookmarks.
- Note: Styles follow Tailwind v4 `@layer` rules cleanly without fighting `!important` utility overrides.

### Theme & i18n Safety

- **No-flash theme:** An inline script in `__root.tsx` sets the theme class on `<html>` before first paint.
- **Route transition overlay (`route-loading-overlay.tsx`):** Clicking an internal link or triggering a pending TanStack Router transition displays a blurred, slightly darkened full-screen overlay featuring the brand **Lambda (λ) ghost-shine SVG** until the destination route settles, preventing brief outgoing-page flashes.
- **i18n (`src/lib/i18n.tsx`):** Supports `en-US` and `zh-CN`. `useOptionalI18n()` protects root `ErrorComponent` and `NotFoundComponent` so crashes outside `I18nProvider` never cascade.

---

## 3. Global Search, Instant Class Filters & Virtualisation

On `/resources` (`src/routes/resources.index.tsx` & `src/components/lambda-prep/advanced-search-bar.tsx`):

- **Instant class filters** (`ICSE 9`, `ICSE 10`, `ISC 11`, `ISC 12`) sit directly **before** the preset category chips (`Prelims`, `PYQs`, `Sample / SQP`, `Solutions`, `Notes`, `CFQs`, `Syllabus`), making one-tap class scoping effortless.
- **Facet computation** scans the full corpus (`computeAvailableFacets()`), never flickering down to zero when another filter is active.
- **Parallel retryable shard loading:** `loadAllLibraryFiles()` in `src/lib/resources-data.ts` loads per-subject shards in bounded parallel batches (`SHARD_CONCURRENCY = 6`) with `importWithRetry` and `Promise.allSettled` partial-failure guards (never caches an incomplete load).
- **Window virtualisation:** `VirtualFileGrid` switches to `useWindowVirtualizer` above 60 hits — no trapped inner scroll boxes.

---

## 4. Desktop 25ms Resource Card Hover Popout

`src/components/lambda-prep/pdf-card-hover-preview.tsx` + `src/lib/pdf-hover-preview.ts` power a lag-free desktop card popout preview across **resource lists only** (explicitly **not** popping out the embedded PDF viewer itself):

- **Trigger:** Hovering any element carrying `data-pdf-preview-id` for **`PDF_HOVER_PREVIEW_DELAY_MS = 25` ms** on desktop pointer devices.
- **Where it is wired (`data-pdf-preview-id`):**
  - Search results (`/resources` — `src/routes/resources.index.tsx`)
  - Resource browsers & lists (`/resources/cisce`, `/resources/community` — `source-class-picker.tsx`)
  - Subject hub folders (`subject-hub-folders.tsx`)
  - Continue studying strip (`continue-studying-strip.tsx`)
  - Bookmarks hub (`/bookmarks` — `src/routes/bookmarks.tsx`, with expandable inline hover stats cards)
  - Offline Library (`/offline` — `src/routes/offline.tsx`)
- **Viewport-clamped positioning:** `computeHoverPopoutRect()` renders the popout via React `createPortal`, anchored to the hovered card's center while clamping within screen margins so nothing clips off-edge.
- **Snappy low-scale animation:** Uses subtle `scale(0.985)` / `120ms` open and `90ms` close transitions on cards and Continue Studying tiles so scanning lists feels crisp and calm.
- **Live stats with 5-minute cache:** Fetches views, comments, and ratings via **one bundled `getResourceWatchBundle` RPC** (`recordView: false`), deduplicates in-flight requests (`inFlightStats`), and caches results for `PDF_HOVER_PREVIEW_STATS_TTL_MS = 5 min` so repeated hovers stay instant.
- **Displays:** Full untruncated filename, file kind icon, file size, context/class metadata, compact view count, comment count, and star rating.
- **Class viewer & Resources polish:** Removed the *Continue studying* strip from `/classes/:classId` (kept on Home `/`), added the `TimetableHubBadge` inside Resources when `class` is `icse-10` or `isc-12`, and styled top 3 streak leaderboard entries with subtle **gold, silver, and bronze** gradient glows.

---

## 5. Offline Library Redesign (`/offline`)

`src/routes/offline.tsx` matches the visual language of Lambda Prep while keeping explicit saves and recent study caches distinct:
- **Saved offline (`offline-pdfs-v1`):** **30-day TTL** with expiry countdown (`Expires in Xd` / `<1h`).
- **Recently studied (`pdf-chunks-v1`):** **7-day TTL**, strictly showing only **fully cached** PDFs (never partial range slices).
- Consistent surface cards with **enlarged, comfortable reading typography** (matching `/bookmarks`), search bar, subtle border hierarchy, live online/offline indicator, total storage used (`getOfflineStorageUsedBytes()`), and hover popout support (`data-pdf-preview-id`).
- Supports **both offline PDFs and offline images** (`PdfReader` + `ImageReader`), fullscreen mode, Dark Reading Mode invert toggle, one-click local file download, and instant deletion.

---

## 6. Key Component Map (`src/components/lambda-prep/`)

| Group | Key Components |
| :--- | :--- |
| **Shell & Navigation** | `shell.tsx`, `back-link.tsx`, `stream-tabs.tsx`, `onboarding-tour.tsx`, `onboarding-steps.tsx`, `timetable-hub-badge.tsx`, `fliky-island.tsx`, `new-year-2027-popup.tsx`, `study-doodles.tsx` |
| **Flicky AI Chat** | `ai-chat-panel.tsx`, `ai-markdown.tsx` (KaTeX + Mermaid/SVG/ASCII), `FlickyPromptsPanel` |
| **Catalogue & Search** | `advanced-search-bar.tsx`, `source-class-picker.tsx`, `subject-hub-folders.tsx`, `virtual-file-grid.tsx`, `pdf-card-hover-preview.tsx`, `class-trending.tsx`, `continue-studying-strip.tsx` |
| **Viewer & Reader** | `resource-watch.tsx`, `pdf-reader.tsx`, `pdf-page.tsx`, `pdf-ink-layer.tsx`, `pdf-thumbnail-sidebar.tsx`, `image-reader.tsx`, `cache-source-badge.tsx`, `frame-status.tsx`, `offline-download-button.tsx` |
| **Community & Actions** | `bookmarks-panel.tsx`, `resource-rating.tsx`, `file-rating-badge.tsx`, `resource-comments.tsx`, `share-widget.tsx`, `share-qr.tsx`, `report-issue-modal.tsx`, `doxxmarks-link.tsx`, `community-links.tsx` |
| **Admin (`admin-analytics/`)** | `admin-overview.tsx`, `deep-analytics-view.tsx`, `flicky-prompts-panel.tsx`, `admin-ai-chat-panel.tsx`, `class-subject-panel.tsx`, `pages-matrix.tsx`, `command-palette.tsx`, `export-menu.tsx`, `sync-resources-panel.tsx`, `d1-usage-panel.tsx`, `md5-coverage-strip.tsx`, `info-popover.tsx`, `admin-ui.tsx`, `admin-skeleton.tsx` |

---

## 7. DevTools Console Diagnostics (`src/lib/dev-console.ts`)

Developers and curious students can inspect live app health right from browser DevTools without noisy raw stack traces or leaked secrets:
- Styled, color-coded single-line milestones prefixed with **`λ <scope>`**: `boot`, `sw`, `cache`, `offline`, `pdf`, `search`, `storage`, `router`, `ai`, `stream`, `beacon`, `ui`, `perf`, `network`, `window`.
- Persistent preferences (`lp:dev-console-prefs:v1`): console on/off, **Short vs Verbose** mode (`verboseOnly` events stay hidden in Short mode), timestamps, metadata, debug-level toggle, and per-scope filters.
- Automatic sanitization redacts sensitive metadata keys (`apiKey`, `token`, `secret`, `passcode`, `password`, `authorization`, `cookie`, `email`, `prompt`, `session`, `credential`, `auth`) and `gsk_` strings before printing or buffering.
- Maintains a 400-entry in-memory ring buffer viewable inside **`/admin?section=logs`** (zero D1 reads/writes).
- **`await window.__lambdaStatus()`** returns a live `LambdaRuntimeSnapshot`, and **`window.__lambdaDebug`** provides quick console controls.
