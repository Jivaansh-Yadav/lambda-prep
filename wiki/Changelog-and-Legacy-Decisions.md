# Changelog & Legacy Decisions

This page is the **backtracking ledger** for Lambda Prep: it records legacy behaviors that were removed or replaced, **why** they were removed (the exact bug or trade-off), **what** replaced them, and **where** the code lives today.

---

## PDF Viewer & Offline Cache

| Area | Legacy behavior (removed) | Why it was removed / changed | Current implementation | Key files |
| --- | --- | --- | --- | --- |
| **Offline Cache badge** | Reported `cacheSource = "browser"` whenever the initial `512 KiB` byte-range chunk hit `pdf-chunks-v1`. | Misleadingly displayed "Offline Cache" when only a partial slice was cached locally, causing broken expectations offline. | `cacheSource = "browser"` is emitted only when the full file is stored locally (`offline-pdfs-v1` or `progressiveDone === true`); partial chunks preserve speed while showing their stored `hit`/`miss` origin. | `src/lib/pdf-range-transport.ts`, `src/components/lambda-prep/pdf-reader.tsx` |
| **Offline & chunk retention** | Stored entries in `offline-pdfs-v1` and `pdf-chunks-v1` indefinitely with no age expiry. | Stale papers accumulated forever without refreshing or freeing disk space. | Both buckets enforce a 7-day TTL (`OFFLINE_PDF_TTL_MS`, `PDF_CHUNK_CACHE_TTL_MS`). Legacy entries fall back to `savedAt + 7d`. Expired items are filtered synchronously and purged on read, list, housekeeping, and boot. | `src/lib/offline-pdf-store.ts`, `src/lib/pdf-cache-api.ts` |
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

## Earlier Major Migrations (Summary)

- **Server-buffered `/contribute` uploads → Direct browser-to-Drive resumable uploads:** Eliminated Worker memory pressure and double-transfers (`src/lib/contribute-upload-client.ts`, `src/lib/contribute-server.ts`).
- **Nested 600 px search scroller → Window-scrolled virtualisation:** Replaced the wheel-trapping inner scroll box with `useWindowVirtualizer` above 60 hits in `VirtualFileGrid` (`src/routes/resources.index.tsx`).
- **Sticky search toolbar with `backdrop-filter` → Normal-flow scrolling toolbar:** Removed pinning on `/resources` because the `backdrop-filter` containing block misplaced the fixed mobile filter sheet.
- **Unindexed `localStorage`-only bookmarks → Dual-layer `localStorage` + IndexedDB mirror (`lambda-prep-study-db`):** Added live persistence checks and hash-based zero-backend share links.
- **Separate PDF/search datasets → Per-subject code-split shards:** Prevents ISC 12 visitors from downloading ICSE 9's catalogue (see [Resource-Pipeline](Resource-Pipeline)).
