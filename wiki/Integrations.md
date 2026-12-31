# Integrations Handbook

Lambda Prep connects cleanly to external platforms while keeping **all secrets server-side in D1 or Pages environment secrets** and degrading gracefully whenever an integration is absent.

> **Related pages:** [Backend](Backend) · [Admin Sync & Cross-Sync](Admin-Sync-and-Cross-Sync) · [Resource Pipeline](Resource-Pipeline) · [Doxxmarks & Revision Notes](Doxxmarks-and-Revision-Notes) · [Database](Database)

---

## 1. Google Drive

**Primary role:** Canonical file store for all **6,897+ study files**, direct target for `/contribute` uploads, and live source for **Admin → Sync resources**.

- **Storage table:** `drive_integration` (`id = 1`) holds `folder_id`, `service_account_json`, and optional OAuth 2.0 credentials (Client ID, Client Secret, Refresh Token).
- **Code:** `src/lib/drive-integration-server.ts`, `src/lib/drive-webcrypto-auth.ts`, `src/lib/admin-sync-download-server.ts`, `src/lib/download-server.ts`.

### Two Auth Modes

| Mode | Scope / Credential | Used By |
| :--- | :--- | :--- |
| **Service Account (read-only)** | WebCrypto RS256 JWT (`drive.readonly`) | Public `/api/resources/download`, PDF reader byte-range streaming, GitHub Actions crawl fallback |
| **OAuth 2.0 Refresh Token** | Client ID + Client Secret + Refresh Token (`preferOAuth = true`) | **All Admin Sync ops** (live folder tree, child listing, Extra Drive scanning, `/api/admin/sync-download`), write operations (uploads, rename, trash, create folder) |

- OAuth access tokens are memoised in `oauthTokenCache` keyed by ``${clientId}|${refreshToken.slice(-16)}`` with a 60s expiry margin; refresh failures clear the cache immediately.

### Key Mechanics

- **Drive Shortcut Resolution:** `listDriveFolderFilesReadOnly()` resolves `application/vnd.google-apps.shortcut` entries by fetching target metadata with the same `preferOAuth` flag so shortcuts to files outside `folder_id` download reliably in Admin Sync.
- **Native Workspace Docs:** `application/vnd.google-apps.*` (Docs/Sheets/Slides, excluding shortcuts) cannot be downloaded as raw PDFs/binaries; `/api/admin/sync-download` returns HTTP `422` and sync logs skip them cleanly.
- **Direct Browser-to-Drive Resumable Uploads (`/contribute`):**
  1. Server mints a resumable session URI (`createUploadSession`) with fixed parent folder, MIME type, stamped name, and `contributionToken` in `appProperties`.
  2. Browser uploads in **4 MiB chunks** via `XMLHttpRequest` (`src/lib/contribute-upload-client.ts`), retrying `308` partial offsets.
  3. Server verifies completion (`getUploadSessionStatus`), checks byte size & token, then saves a `resource_contributions` row.
  4. `sweepOrphanedContributionUploads` trashes abandoned stamped uploads older than 24 hours.
- **Rate-Limit Handling (`429` / `503`):** Google Drive limits ~1,000 req / 100s. Both the student PDF reader (3 paused retries × 3s → Drive preview iframe) and Admin Sync (`1.5s`, `3s` backoff) handle `429`/`503` without firing duplicate bursts.

---

## 2. Cloudflare Platform

| Service | Configuration / Table | Purpose |
| :--- | :--- | :--- |
| **Cloudflare Pages** | `wrangler.toml`, Nitro `cloudflare-pages` preset, `nodejs_compat` | Hosts static assets, `_headers`, `_redirects`, and SSR worker (`dist/_worker.js`) |
| **Cloudflare D1** | Binding `DB` → `lambda-prep-db` (`schema.sql` v6, 27 tables) | Analytics, counters, Flicky prompts, comments, ratings, contributions, replies, reports, integration creds, caches |
| **Cloudflare Edge GraphQL** | `cloudflare_integration` + `cloudflare_analytics_cache` | Server-side traffic, bandwidth, status, country, and device telemetry merged in Admin Deep Analytics |
| **Cloudflare Web Analytics (RUM)** | `VITE_CF_BEACON_TOKEN` + `cloudflare_rum_cache` | Real-user pageview and Web Vitals measurements (`static.cloudflareinsights.com` → `cloudflareinsights.com`) |
| **Cloudflare Edge Cache** | Used inside `download-server.ts` | Caches public byte-range PDF slices at the edge (`x-lambda-cache: hit/miss`) |

> Forking tip: set `VITE_CF_BEACON_TOKEN=off` during build to disable the Web Analytics script.

---

## 3. GitHub & GitHub Actions

- **Storage table:** `github_integration` (`id = 1`) stores `pat`, `owner`, `repo`, `workflow_file`, and `ref`.
- **Code:** `src/lib/github-integration-server.ts`, `src/lib/github-fetch.ts`, `src/lib/workflow-progress.ts`.
- **Pipeline:** `.github/workflows/update-resources.yml` runs weekly (**Monday 03:23 UTC**) and on demand from `/admin`, reading Drive creds directly from D1 (`fetch-credentials.mjs`), crawling, splitting shards, updating `src/data/resource-counts.json`, and pushing to `main` (which triggers Cloudflare Pages deploy).
- **Live Tracker & Diff Viewer:** `/admin` parses `[Category]` tags from step names (`Setup`, `Crawl`, `Datasets`, `Commit`), polls every 3s while active, and diffs added/renamed/removed files between runs.
- **Wiki Publishing:** `scripts/push-wiki.sh` syncs the versioned `wiki/` directory to the GitHub Wiki repository.

---

## 4. Doxxmarks Companion Site

- **Code:** `src/lib/doxxmarks.ts`, `src/lib/outbound-tracking.ts`, `src/lib/outbound-server.ts`, `src/components/lambda-prep/doxxmarks-link.tsx`.
- **Role:** Hosts chapter video lessons and revision notes paired with Lambda Prep's paper library.
- **Attribution:** Every outbound link carries UTMs (`utm_source=lambda-prep`, `utm_medium=lp|class-hub`) and records a row in `outbound_clicks` (`entry`, `board`, `class_slug`, `subject`, `country`).
- See **[Doxxmarks & Revision Notes](Doxxmarks-and-Revision-Notes)** for class-mapping details.

---

## 5. Browser & Web Platform APIs

| API | Module(s) | Purpose |
| :--- | :--- | :--- |
| **File System Access API** | `src/lib/browser-folder-sync.ts` | Persistent directory handle storage in IndexedDB, reading/writing synced PDFs, periodic `<Lambda Prep>/sync/` artifacts (`md5-index`, `local-md5-index`, `sync-log.txt` + dated snapshots), and pruning extra local files |
| **IndexedDB (`lambda-prep-study-db`)** | `src/lib/study-storage.ts`, `src/lib/browser-folder-sync.ts` | Mirrors `lp_study_lists_v2` bookmarks and persists the admin's local sync folder handle |
| **Cache Storage API** | `src/lib/offline-pdf-store.ts`, `src/lib/pdf-cache-api.ts` | `offline-pdfs-v1` (**30-day TTL** for saved PDFs) and `pdf-chunks-v1` (**7-day TTL** for recently studied full PDFs & 512 KiB–8 MiB byte ranges) |
| **Persistent Storage / Permissions API** | `src/lib/study-storage.ts` | `navigator.storage.persisted()` and `navigator.permissions.query({ name: 'persistent-storage' })` surfaced live on `/bookmarks` |
| **Service Worker (`public/sw.js`)** | `src/routes/__root.tsx`, `public/sw.js` | Runtime caching with strict guard refusing to cache HTML fallbacks under `.js`/`.mjs`/`.css` paths |
| **Canvas + Pointer Events (`getCoalescedEvents`)** | `src/components/lambda-prep/pdf-ink-layer.tsx` | Excalidraw-style taper pen annotations with synchronous `pointerup` flush |
| **Fullscreen API** | `src/hooks/use-fullscreen.ts` | Distraction-free PDF and image reading |
| **QR Encoder + Web Share** | `src/lib/qr-code.ts`, `src/lib/qr-art.ts`, `src/components/lambda-prep/share-qr.tsx` | Pure SSR-safe ISO 18004 QR generation and native share sheet |
| **Client-Side PDF Export (`jspdf`)** | `src/lib/admin-export.ts` | Branded analytics PDFs, Markdown, and CSV exports built completely in the browser |

---

## 6. NVIDIA NIM AI (Flicky-Talkie & Admin Copilot)

- **Code:** `src/lib/ai-chat-server.ts`, `src/lib/ai-context-server.ts`, `src/lib/ai-admin-context-server.ts`, `src/lib/flicky-prompt-log.ts`.
- **Server-Only Secrets:** `NVIDIA_FLICKY_API_KEY` (student Flicky-Talkie) and `NVIDIA_ADMIN_API_KEY` (admin AI copilot + Overview executive summary). Never exposed to client bundles.
- **Resilience & Privacy:** Multi-model upstream fallback (`NVIDIA_TEXT_MODELS` / `NVIDIA_VISION_MODELS`), verbatim HTTP panic status surfacing (`429`, `502`, `503`), and privacy-preserving logging into `flicky_student_prompts` (user ID, prompt text, and text attachment signaller only — never file bytes or contents).
