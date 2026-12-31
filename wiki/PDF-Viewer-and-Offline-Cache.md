# PDF Viewer, Offline Cache & Resilience

The in-app PDF reader (`src/components/lambda-prep/pdf-reader.tsx`) replaces passive iframe embeds with a custom PDF.js viewer built for fast cold opens on Google Drive, low-bandwidth mobile sessions, local annotation, offline reading, and graceful degradation during Drive rate limits.

---

## Streaming & Byte-Range Architecture

`src/lib/pdf-range-transport.ts` opens an adaptive byte-ranged session (`openChunkedPdfSession`) against `/api/resources/download`:

- **Initial cover fetch:** `512 KiB` (`DEFAULT_PDF_CHUNK_SIZE`) so Page 1 paints quickly on cold Drive origin fetches.
- **Adaptive windowing:**
  - **Linearized PDFs (`/Linearized`):** exact on-demand `256 KiB` reads with optional non-blocking `/E` remainder warmup and no background bulk prefetch.
  - **Cloudflare Edge Cache `HIT`:** first 4 invocations stay `512 KiB` for fast xref/cover reads, then shift to `2 MiB` aligned blocks.
  - **Google Drive `MISS`:** `4 MiB` aligned blocks ramping to `8 MiB` aligned blocks during sequential scrolling.
- **Browser chunk cache (`pdf-chunks-v1`):** managed by `src/lib/pdf-cache-api.ts` with `MAX_PDF_CACHE_ENTRIES = 300`, quota-exceeded eviction (`EVICT_ON_QUOTA_COUNT = 35`), corrupt/truncated byte-length verification, and legacy bucket cleanup.
- **Concurrency bound:** `MAX_CONCURRENT_RANGE_FETCHES = 8` with LIFO prioritization for newly requested active-page chunks.

---

## Offline Cache Badge & 30-Day / 7-Day Retention

### Why the badge behavior changed (legacy vs. current)
- **Legacy behavior (removed):** Whenever the initial `512 KiB` byte-range slice hit `pdf-chunks-v1`, `openChunkedPdfSession()` set `cacheSource = "browser"`, which rendered the **Offline Cache** badge even when most of the PDF was still on Google Drive. That misled students into assuming the entire file was available offline.
- **Current behavior:** `cacheSource === "browser"` is emitted **only** when the entire file is stored locally — either:
  1. Explicitly saved in `offline-pdfs-v1` (`readOfflinePdfBytes()`), or
  2. Fully covered by `pdf-chunks-v1` (`progressiveDone === true`, i.e. `data.byteLength >= totalBytes`).
  Partial chunk hits now preserve their speed benefit while reporting their true stored origin (`x-lambda-cache` → `"hit"` or `"miss"`).

### 30-day saved offline & 7-day recent retention policy
- **Legacy behavior (removed):** Neither `offline-pdfs-v1` nor `pdf-chunks-v1` expired entries by age; files persisted indefinitely until manual removal or browser quota eviction.
- **Current behavior:** Explicitly saved PDFs and recent cache slices use tailored retention windows:
  - `OFFLINE_PDF_TTL_MS = 30 * 24 * 60 * 60 * 1000` (**30 days**) in `src/lib/offline-pdf-store.ts` for explicitly saved offline PDFs (`offline-pdfs-v1`).
  - Stamps `savedAt`, `expiresAt`, and response headers `X-Lambda-Saved-At` / `X-Lambda-Expires-At`.
  - `listOfflinePdfs()`, `readOfflinePdfBytes()`, and idle startup `pruneExpiredOfflinePdfs()` automatically purge expired copies.
  - `PDF_CHUNK_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000` (**7 days**) in `src/lib/pdf-cache-api.ts` stamps `X-Lambda-Cached-At` on every chunk, powers the **Recently studied** section on `/offline` (showing fully cached PDFs only), and evicts expired chunks on read and during `runPdfCacheHousekeeping()`.

---

## HTTP 429 / 503 Rate-Limit Retry & Drive Preview Fallback

Google Drive quotas (~1,000 req / 100s) can temporarily return `429` or `503` during traffic spikes.

### Why the old behavior was replaced
- **Legacy behavior (removed):**
  1. `openChunkedPdfSession()` caught HTTP `429` / `503` inside its inner retry loop and immediately fired a duplicate back-to-back request (doubling quota pressure).
  2. `pdf-reader.tsx` aborted straight into a hard error screen: *"This PDF is temporarily busy on Google Drive. Please wait a moment and retry."*
- **Current behavior:**
  1. `pdf-range-transport.ts` immediately rethrows `429` and `503` via `isRateLimitedPdfError()` — **exactly 1 network request per attempt** (zero duplicate bursts).
  2. `pdf-reader.tsx` runs **`RATE_LIMIT_MAX_RETRIES = 3`** paused retries with a **`RATE_LIMIT_RETRY_DELAY_MS = 3000`** (3-second) live countdown in the loading screen:
     `Server busy, trying again (1/3) in 3s…` → `2s…` → `1s…` (up to `3/3`, **4 requests total max**, spaced 3.0s apart).
  3. If all 3 paused retries still return `429` / `503`, the reader switches to `status === "fallback"`:
     - Renders an amber heavy-load notice banner with **Retry full reader**, **Open in Drive**, and **Download** actions.
     - Embeds `https://drive.google.com/file/d/<fileId>/preview` with Dark Reading Mode invert support (`resource-pdf-inverted`).
  4. Uses the `.pdf-fallback-wrap` layout class alongside `.pdf-reader-viewport.is-fallback` (`overflow: hidden; padding: 0; scrollbar-gutter: auto;`) so the global `.content-sandbox-frame iframe { position: absolute; inset: 0; }` rule never overlaps the banner.

---

## Ink Layer, Taper Pen & Fast-Stroke Fix

- **Taper pen (`src/lib/pdf-viewer.ts`):** Upgraded velocity/pressure sensitivity and organic edge taper for stronger stroke-width contrast modeled after Excalidraw.
- **Disappearing fast strokes (`src/components/lambda-prep/pdf-ink-layer.tsx`):**
  - **Root cause (legacy bug):** Fast pen/taper strokes finished before the queued `requestAnimationFrame` flushed, leaving the stroke hidden until the next pointer gesture triggered a repaint.
  - **Fix:** Added `pendingStrokesRef`, cancelled stale `rafRef` callbacks before flushing, drained `getCoalescedEvents()` during `pointermove`, and appended the final `pointerup` point synchronously before committing.

---

## Loading Screen Study Tips & Subject Puns

`src/lib/pdf-study-tips.ts` displays a randomized curved-edge study tip, Doxxmarks revision reminder, or subject-related pun/joke above the animated lambda ghost while PDFs load. Doxxmarks tips include a direct tracked `Open Doxxmarks →` hand-off button (`recordDoxxmarksClick("lp")`).

---

## DevTools Diagnostics Console

`src/lib/dev-console.ts` replaces noisy stack traces with crisp, color-coded single-line browser console milestones:

- One-time `λ lambda.prep` startup banner with TTL & route summary.
- `λ sw`, `λ offline`, `λ cache`, `λ search`, and `λ pdf` confirmations with timings and deduplication (`onceKey`) so React StrictMode never prints duplicates.
- Live read-only inspector: run `await __lambdaStatus()` in browser DevTools to inspect online state, active route, offline/chunk TTLs, service worker status, saved offline PDF count/size, and cached chunk count.

---

## Key Files & Tests

| File | Responsibility |
| --- | --- |
| `src/components/lambda-prep/pdf-reader.tsx` | PDF.js viewer, 3×3s 429 retry loop, Drive preview fallback |
| `src/lib/pdf-range-transport.ts` | Adaptive byte-range streaming, full-file-only `browser` badge check, `isRateLimitedPdfError()` |
| `src/lib/offline-pdf-store.ts` | Dedicated `offline-pdfs-v1` bucket, `OFFLINE_PDF_TTL_MS` (30 days), auto-expiry |
| `src/lib/pdf-cache-api.ts` | `pdf-chunks-v1` byte-range cache, `PDF_CHUNK_CACHE_TTL_MS` (7 days), housekeeping |
| `src/components/lambda-prep/pdf-ink-layer.tsx` | Pointer drawing layer & fast-stroke flush fix |
| `src/lib/pdf-viewer.ts` | Taper pen geometry & velocity/pressure width curve |
| `src/lib/pdf-study-tips.ts` | Randomized study tips, Doxxmarks prompts & subject puns |
| `src/lib/dev-console.ts` | Styled DevTools milestones & `window.__lambdaStatus()` |
| Tests | `offline-pdf-store.test.ts`, `pdf-cache-api.test.ts`, `pdf-range-transport.test.ts`, `pdf-viewer.test.ts`, `pdf-study-tips.test.ts`, `cache-source-badge.test.tsx`, `dev-console.test.ts` |
