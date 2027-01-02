# Backend Handbook

Lambda Prep runs as a single **TanStack Start + Nitro** server deployed on **Cloudflare Pages** (`src/server.ts`). There is no separate Express/Fastify tier: SSR rendering, custom binary/beacon HTTP endpoints, and RPC-style server functions (`createServerFn`) all execute inside the same Cloudflare Worker edge runtime with request-scoped access to **Cloudflare D1** (`env.DB`).

> **Related pages:** [Database](Database) · [Admin Sync & Cross-Sync](Admin-Sync-and-Cross-Sync) · [Integrations](Integrations) · [Deployment](Deployment)

---

## 1. Request Lifecycle (`src/server.ts`)

`vite.config.ts` points `tanstackStart.server.entry` at `src/server.ts`. Every incoming HTTP request follows this pipeline:

1. **Short-link interception** — `resolveShortRedirect(url)` checks `/drive` and `/github` (`src/lib/redirects.ts`) and immediately returns a `302` (`cache-control: public, max-age=300`) before SSR runs.
2. **Environment resolution** — `resolveCloudflareEnv()` checks the `env` argument, `request.runtime.cloudflare.env`, and `globalThis.__env__` so Nitro 3's Pages adapter always exposes `DB`, `ADMIN_PASSCODE`, and `ADMIN_SESSION_SECRET`.
3. **Raw HTTP API dispatch** — Five custom endpoints bypass React SSR (see Section 2).
4. **TanStack Start SSR & server functions** — Wrapped inside `runWithDbEnv(runtimeEnv, ...)` using Node's `AsyncLocalStorage` (`src/lib/db.ts`), then passed through `normalizeCatastrophicSsrResponse()`.
5. **Security header injection** — `withSecurityHeaders()` attaches CSP, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, and `Cross-Origin-Opener-Policy` without clobbering route-specific headers.

### Catastrophic SSR Normalisation

h3 converts uncaught handler throws into HTTP `500` JSON responses (`{"unhandled":true,"message":"HTTPError"}`), which a normal `try/catch` misses. `normalizeCatastrophicSsrResponse()` detects that payload, logs the error recorded by `src/lib/error-capture.ts`, and returns the styled HTML error document from `src/lib/error-page.ts`.

### Security Headers & CSP

| Header | Value / Scope | Rationale |
| :--- | :--- | :--- |
| `Content-Security-Policy` | `default-src 'self'`, `script-src-attr 'none'`, `object-src 'none'`, allowlisted `drive.google.com`, `docs.google.com`, `fonts.googleapis.com`, `fonts.gstatic.com`, `static.cloudflareinsights.com`, `cloudflareinsights.com`, `www.googleapis.com` | Allows PDF previews, Google Fonts, Cloudflare RUM, and direct browser-to-Drive uploads while blocking inline event handlers and unknown origins |
| `frame-ancestors` | Public: `'self' https://*.e2b.app https://*.eazo.dev https://*.eazo.ai` · `/admin`: **`'none'`** | Permits preview embeds on public pages while strictly blocking clickjacking on `/admin` |
| `X-Content-Type-Options` | `nosniff` | Prevents MIME sniffing |
| `Referrer-Policy` | `strict-origin-when-cross-origin` | Limits referrer leakage across origins |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=(), payment=(), usb=(), fullscreen=(self "https://drive.google.com")` | Locks down sensors while letting both the app and Drive's PDF iframe toggle fullscreen |
| `Cross-Origin-Opener-Policy` | `same-origin` | Isolates top-level browsing context |

`X-Frame-Options` is intentionally omitted so `frame-ancestors` stays the single source of truth.

---

## 2. Raw HTTP API Endpoints

| Endpoint | Methods | Handler | Auth | Purpose |
| :--- | :--- | :--- | :--- | :--- |
| `/api/resources/download` | `GET`, `HEAD` | `src/lib/download-server.ts` | Public (catalogue/descendant scoped) | Streams public PDFs/images with HTTP `Range` support, Cloudflare Edge Cache, and `drive.readonly` service-account auth |
| `/api/files` | `GET` | `src/lib/files-list-server.ts` | Public | Lists public resource catalogue metadata for external/client queries |
| `/api/admin/sync-download` | `GET`, `HEAD` | `src/lib/admin-sync-download-server.ts` | Admin cookie (`ADMIN_SESSION_COOKIE`) | Passcode-gated proxy for **Admin → Sync resources**. Streams live Drive files, newly uploaded files not yet in static JSON, Drive shortcut targets, and Extra Drive Subfolder links using **OAuth preference** |
| `/api/analytics/beacon` | `POST` | `src/lib/engagement-server.ts` | Public (rate-limited) | Receives delta/leave site engagement beacons into D1 daily & hourly rollups |
| `/api/analytics/resource-time` | `POST` | `src/lib/engagement-server.ts` | Public (rate-limited) | Receives active PDF reading-time checkpoints into `resource_daily_time` & `resource_hourly_time` |

### Status Code Discipline (`/api/admin/sync-download`)

- `401` — Missing or invalid HMAC admin session cookie.
- `400` — Malformed Drive ID (`isDriveId()` failed).
- `404` — File missing or trashed on Google Drive.
- `422` — Native Google Workspace document (`application/vnd.google-apps.*`, excluding shortcuts) that cannot be downloaded as raw binary.
- `429` / `503` — **Preserved verbatim** from Google Drive upstream (never masked as `502`) so the browser sync runner can pause, back off (`1.5s`, `3s`), and retry cleanly.
- `502` — Unexpected upstream Drive/network failure.
- `200` — Streamed binary response with `cache-control: private, no-store` and `x-content-type-options: nosniff`.

---

## 3. Server Function Modules (`src/lib/*-server.ts`)

All RPC endpoints use TanStack Start's `createServerFn` and stay strictly server-safe so Node-only modules (`node:async_hooks`, etc.) never leak into client bundles.

### Public & Student-Facing Modules

| Module | Responsibilities |
| :--- | :--- |
| `views-server.ts` | Increment and read lifetime, daily (IST), and hourly (UTC) view counts (`getResourceViewCount`, trending queries) |
| `resource-watch-bundle-server.ts` | **Bundled RPC** (`getResourceWatchBundle`) returning views (with optional bot-guarded, rate-limited view increment), ratings, shares, bookmark counts, and comments in **1 HTTP request** for Resource Watch and card hover previews |
| `ratings-server.ts` | Per-`(file_id, voter_id)` 1–5 star ratings and averages |
| `comments-server.ts` | Public resource comments (1–2,000 chars) and comment listing |
| `shares-server.ts` | Share counter increments per Drive file ID |
| `bookmarks-server.ts` | Privacy-safe aggregate bookmark counters (`resource_bookmarks`, `bookmark_daily_stats`) — never stores user bookmark lists |
| `engagement-server.ts` | Beacon ingestion handlers (`handleEngagementBeacon`, `handleResourceTimeBeacon`) |
| `contribute-server.ts` | Direct browser-to-Drive resumable upload session creation, server verification on finish, Drive-link submissions, orphan sweeping (24h TTL) |
| `contact-server.ts` | Footer contact form submission handler |
| `resource-issues-server.ts` | Inline “Report an issue” submissions (`resource_issues`) |
| `campaign-server.ts` | Landing UTM / `?ref=` visit attribution |
| `outbound-server.ts` | Doxxmarks exit logging (`outbound_clicks`) |
| `resource-lookup-server.ts` | Server-side catalogue lookups by Drive file ID |
| `ai-chat-server.ts` | Student Flicky-Talkie & Admin Flicky NIM chat gateway (`NVIDIA_FLICKY_API_KEY` / `NVIDIA_ADMIN_API_KEY`), HTTP status propagation, and per-user prompt logging (`flicky_student_prompts`) |
| `ai-context-server.ts` / `ai-admin-context-server.ts` | Flicky-Talkie system prompt (full 2027 CISCE schedules + Doxxmarks) and Admin Copilot RAG over `README.md`, `AGENTS.md`, full `schema.sql`, `wiki/*`, and live analytics |
| `student-notifications-server.ts` | Aggregates personal status notifications (`user_id`-scoped contributions, team replies, issue report updates) for Fliky's **New** inbox |
| `schema-compat-server.ts` | Once-per-isolate `PRAGMA` additive column/table guard (`ensureV6PromptAndInboxSchema`) |

### Admin, Auth & Integration Modules

| Module | Responsibilities |
| :--- | :--- |
| `admin-server.ts` | Passcode login/logout/session check, Overview metrics, Contributions & Messages moderation + direct replies, Reports triage, live Drive sync root & children, Extra Drive link scanning |
| `admin-engagement-server.ts` | **Isolated pure `createServerFn` module** for `getAdminSiteEngagement` (extracted from `engagement-server.ts` to prevent `node:async_hooks` client-bundle leaks) |
| `admin-flicky-prompts-server.ts` | Passcode-gated per-user Flicky-Talkie student prompt analytics reader |
| `admin-session.ts` / `admin-token.ts` | HMAC-SHA256 signed `HttpOnly` session cookie minting and verification (`verifyAdminSessionToken`) |
| `admin-sync-download-server.ts` | Admin-only Drive binary stream proxy with OAuth preference |
| `drive-integration-server.ts` | Drive credentials from D1, OAuth refresh-token exchange + keyed cache, WebCrypto service-account JWT auth, folder listing, shortcut resolution, file streaming, resumable uploads, trash/rename/create |
| `github-integration-server.ts` | GitHub PAT integration from D1, workflow dispatch (`update-resources.yml`), live step polling, commit/run diffs |
| `cloudflare-integration-server.ts` | Cloudflare Edge GraphQL & Web Analytics (RUM) fetching with D1 range-keyed caching |
| `schema-version-server.ts` | Live D1 schema version & missing-table health check (`EXPECTED_SCHEMA_VERSION = 6`) |

---

## 4. Dual Google Drive Auth Strategy

`src/lib/drive-integration-server.ts` supports **two distinct credential paths**:

| Traffic class | Auth path | `preferOAuth` | Why |
| :--- | :--- | :---: | :--- |
| **Public PDFs / `/api/resources/download`** | Google Service Account (`drive.readonly`) via WebCrypto JWT (`drive-webcrypto-auth.ts`) | `false` | Lowest privilege, read-only, works seamlessly for public student reads |
| **Admin Sync, Live Tree, Extra Links, Uploads** | **OAuth 2.0 Client ID + Client Secret + Refresh Token** (falls back to Service Account only if OAuth isn't configured) | `true` | Reliable access to folders, newly uploaded files, shortcuts, and write operations without service-account permission gaps |

### Token Cache Keying

`oauthTokenCache` is keyed by ``${clientId}|${refreshToken.slice(-16)}`` with a 60-second expiry margin. Changing OAuth credentials in `/admin` immediately invalidates the old token, and any refresh error clears the cache instead of looping on a dead token.

---

## 5. Authentication, Security & Hardening

- **Passcode gate:** Every admin server function calls `requirePasscode()` and compares secrets using constant-time comparison (`src/lib/secure-compare.ts`).
- **Session cookies:** `ADMIN_SESSION_COOKIE` is HMAC-signed using `ADMIN_SESSION_SECRET` (falling back to `ADMIN_PASSCODE`).
- **Input validation:** Drive IDs are checked via `isDriveId()`, file names pass `sanitizeDownloadFilename()`, cache ranges validate via `isValidCacheRange()`, and regex inputs pass `regex-guard.ts`.
- **Rate limiting:** Public write endpoints use `src/lib/rate-limit.ts` + `src/lib/client-ip.ts` to protect D1's write budget and prevent abuse.
- **No-secret policy:** Service-account JSON, OAuth refresh tokens, GitHub PATs, and Cloudflare API tokens live exclusively in D1 integration tables or Pages secrets — never in client bundles or git.

---

## 6. Database Access & Degraded Mode

`src/lib/db.ts` binds Cloudflare D1 (`lambda-prep-db`, **schema v6, 27 tables**) via `AsyncLocalStorage`:

- `getDb()` returns `null` when no `DB` binding is present (e.g., local preview without Wrangler D1).
- Public catalogue pages, global search, bookmarks, timetables, and offline library **continue operating normally** in degraded mode.
- Counters, reports, and `/admin` return structured `{ configured: false, reason: ... }` states instead of throwing 500s.

See **[Database](Database)** for the complete 27-table schema breakdown and migration commands.
