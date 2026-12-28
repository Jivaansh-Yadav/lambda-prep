# Admin Sync & Cross-Sync

Inside `/admin` → **Manage resources → Sync resources** (`src/components/lambda-prep/admin-analytics/sync-resources-panel.tsx`), admins can mirror the live Google Drive library to a local folder on their computer, verify every file using real streaming **RFC 1321 MD5** checksums, remove obsolete local files safely, run a **Drive vs Local Cross-Sync diff**, and export full chronological sync logs.

> **Related pages:** [Admin & Analytics](Admin-and-Analytics) · [Integrations](Integrations) · [Backend](Backend) · [Changelog & Legacy Decisions](Changelog-and-Legacy-Decisions)

---

## 1. Clean 3-Section Panel Architecture

All verbose inline descriptions were moved into **hover-triggered (`i`) `InfoHint` portal popovers** (also focusable and tap-accessible, clamped strictly inside the viewport) so admins see only crisp controls and real status:

| Section | Tone | Purpose |
| :--- | :--- | :--- |
| **1. Cloud Drive** | `sky` (`ADMIN_TONE_STYLES.sky.iconBg`) | Live Google Drive folder tree (zero static catalog), `Scan all`, `Refresh`, `Open`, plus compact collapsible sub-drawers for **Extra Drive links** and **MD5 audit & duplicates** |
| **2. Local Folder** | `teal` (`ADMIN_TONE_STYLES.teal.iconBg`) | Pick target folder, shows resolved **Lambda Prep base path** (`Artifacts: <base>/sync/`), worker count & speed cap (including reliable **Custom…** KB/s input), verification checkboxes (`Verify local MD5s first`, `Remove extra files at end`, `Skip duplicate MD5s`), Start/Pause/Cancel Sync, live progress bar with auto-save checkpoint status, and **`.txt` / `.json` / `Save to sync/`** exports |
| **3. Cross-Sync** | `violet` (`ADMIN_TONE_STYLES.violet.iconBg`) | `Compare Drive vs Local`, `Diff JSON`, `Local MD5` export, `Apply changes`, **4 KPI summary cards** (Unchanged / Download / Replace / Extra), and a tabbed diff list (showing first 150 items with full Diff JSON export) |

---

## 2. Live Google Drive Tree (Zero Static Data)

Earlier builds rendered the folder tree from committed JSON datasets, hiding newly uploaded Drive files and mismatching Drive structure. That static fallback was completely removed:

- **Server functions (`src/lib/admin-server.ts`):**
  - `getAdminDriveSyncRoot()` — fetches the live Drive root metadata and reports `authMode: "oauth" | "service-account"`.
  - `listAdminDriveSyncChildren()` — lazily fetches real Drive children for any expanded folder (`isDriveId()` validated, passcode-gated, `preferOAuth = true`).
- **Pure tree state (`src/lib/resource-sync.ts`):**
  - `LiveDriveEntry`, `LiveDriveFolderNode`, `createRootLiveDriveNode()`, `applyLiveChildrenToDriveNode()`, `setLiveDriveNodeStatus()`, `findLiveDriveNode()`, `collectUnloadedLiveDriveFolderIds()`, `collectLiveDriveFiles()`, `liveDriveNodeToSyncFolderNode()`.
- **Auto-select BFS crawling & safe scope:** Checking an unloaded folder triggers `crawlSubtreeLive(..., { autoSelect: true })` using synchronous `driveRootRef.current` updates so parallel workers never race or drop folder selections. `computeSafeScopedPrefixes()` returns an explicit `ScopedCleanupPlan` (`{ mode: "all" | "prefixes" | "none"; prefixes }`) so unexpanded/unloaded partial selections resolve to `"none"` rather than accidentally treating local folders as extra files.

---

## 3. OAuth Reliability & Why the HTTP 404 Bug Was Fixed

Every Admin Sync operation now runs with **OAuth 2.0 Client ID + Client Secret + Refresh Token** (`preferOAuth = true` in `drive-integration-server.ts`, falling back to service account only if OAuth is absent).

### Root Cause of Earlier `HTTP 404` Errors
1. `applyLiveChildrenToDriveNode()` tagged live Drive files as `source: "community"`.
2. `buildSyncFileDownloadUrl()` only routed `source === "extra"` to `/api/admin/sync-download`; all other files hit the public `/api/resources/download` route.
3. Public `/api/resources/download` returned `404` for newly uploaded live Drive files not yet in the static JSON and for Drive shortcut targets whose `parents` lived outside `config.folderId`.

### Current Fix
- `buildSyncFileDownloadUrl()` in `src/lib/browser-folder-sync.ts` routes **100% of admin sync downloads** to `/api/admin/sync-download?id=...&v=...`.
- `src/lib/admin-sync-download-server.ts` checks the admin HMAC session cookie, calls `getDriveFileMetadataReadOnly(..., true)` and `streamDriveFileReadOnly(..., true)`, returns `422` for native Workspace docs, and preserves upstream **`429` / `503`** so `startFolderSync` pauses and retries cleanly (`1.5s`, `3s` backoff).

---

## 4. Streaming RFC 1321 MD5 Verification (`src/lib/md5-hash.ts`)

Browsers do not expose `crypto.subtle.digest("MD5")`. Lambda Prep includes a pure, zero-dependency, streaming RFC 1321 implementation:
- `Md5Hasher` class with incremental `update(chunk)` and `digestHex()`.
- `computeMd5Hex()` for small buffers and **`computeBlobMd5Hex()`** for arbitrarily large local PDFs using **1 MiB chunked reads**.
- Includes a `FileReader.readAsArrayBuffer()` fallback (`readBlobChunk()`) for older browsers and jsdom test environments where `Blob.prototype.slice().arrayBuffer` may be unavailable.
- During live downloads in Phase 2, chunks pass straight through `Md5Hasher` so `localRecordsByRelPath` stays live on every completed file without a second disk pass.
- Unit tested against official RFC 1321 test vectors in `src/lib/md5-hash.test.ts`.

---

## 5. Lambda Prep Base Placement & `<Lambda Prep>/sync/` Dated Backtrace Folder

`resolveLambdaPrepBase()` (`src/lib/cross-sync.ts`) ensures all sync metadata lives **inside the Lambda Prep folder right beside `ICSE` and `ISC`**, whether the admin picked:
1. **The Lambda Prep folder itself** (contains `ICSE`/`ISC` or matches the Drive root name) → strips the redundant leading Drive-root segment (`stripPrefix = driveSeg`, `metaSubdirSegments = []`).
2. **A parent folder** (e.g., `Jivaansh/`) → writes files and metadata into `Jivaansh/<driveRootName>/` (`stripPrefix = null`, `metaSubdirSegments = [driveSeg]`).

All MD5 inventories and logs are written into **`<Lambda Prep>/sync/`** (`SYNC_ARTIFACT_DIRNAME = "sync"`). Each artifact maintains both a canonical latest file and a dated snapshot (`YYYY-MM-DD_HH-mm-ss` from `formatSyncArtifactTimestamp()`) for backtracing prior runs:

| Latest file in `sync/` | Dated snapshot in `sync/` | Constant / Helper | Purpose |
| :--- | :--- | :--- | :--- |
| `md5-index.json` | `md5-index-YYYY-MM-DD_HH-mm-ss.json` | `SYNC_MANIFEST_FILENAME` / `buildDatedManifestFilename()` | Cloud Drive MD5 manifest written periodically and on completion |
| `local-md5-index.json` | `local-md5-index-YYYY-MM-DD_HH-mm-ss.json` | `LOCAL_MD5_FILENAME` / `buildDatedLocalMd5Filename()` | Real byte-hashed local folder MD5 inventory kept live during sync (`buildLocalMd5Inventory()`) |
| `sync-log.txt` | `sync-log-YYYY-MM-DD_HH-mm-ss.txt` | `SYNC_LOG_FILENAME` / `buildDatedSyncLogFilename()` | Chronological plain-text log (`formatSyncLogText()`) |

`readExistingManifest()` checks `sync/md5-index.json` first and falls back to legacy root `md5-index.json`. The entire `sync/` directory (`isSyncSystemPath()`) plus dated files and OS clutter (`.ds_store`, `thumbs.db`, `desktop.ini`) are excluded from local hashing, file counts, and extra-file pruning.

---

## 6. Cross-Sync Diff, Periodic Auto-Save & Safe Sync Workflow (`src/lib/cross-sync.ts` & `browser-folder-sync.ts`)

`computeCrossSyncDiff()` compares live Drive entries against local hashed MD5 records (with exact + lowercase matching for Windows/macOS compatibility):

1. **`unchanged`** — Local file exists and MD5 (or size when Drive omits MD5) matches. Skipped automatically.
2. **`toDownload`** — Present on Drive, missing locally. Downloaded into target folder.
3. **`toReplace`** — Exists locally with `md5-mismatch` (or `size-mismatch`). Overwritten with fresh Drive copy.
4. **`extraLocal`** — Exists locally (not a system file or inside `sync/`) but not on Drive inside the selected scope (`scopeMode` + `scopedFolderPrefixes`).

### Periodic Auto-Saving Checkpoints
Long syncs never lose MD5 indices or logs on crash or browser close. `startFolderSync()` flushes `md5-index.json`, `local-md5-index.json`, and `sync-log.txt` (updating both the canonical latest files and the active run's dated snapshot inside `<Lambda Prep>/sync/` via a serialized `writeLock`):
- **At run start** (initial manifest + initial log).
- **After Phase 1** (local MD5 verification inventory saved immediately).
- **Periodically mid-sync** every **15 completed files OR 15 seconds** (`CHECKPOINT_EVERY_FILES = 15`, `CHECKPOINT_INTERVAL_MS = 15_000`).
- **Before Phase 3 cleanup** and **after Phase 3 deletion** (pruning deleted entries from `localRecordsByRelPath`).
- **On Pause, Cancel, Error, or Completion**.

### Safe Extra-File Removal & Exports
When **Remove extra files at end** is checked:
- Deletion only executes **after** downloads and replacements succeed.
- Only files inside `scopedFolderPrefixes` are eligible when `scopeMode === "prefixes"`, or all when `scopeMode === "all"`; `scopeMode === "none"` skips extra-file deletion safely.
- `deleteLocalRelativeFile()` safely prunes empty parent directories while **stopping at `metaSubdirSegments.length`** so the Lambda Prep base folder itself is never deleted.
- Logs retain full run history (`fullLog`, no 60-line truncation) and support one-click `.txt`, `.json`, and `Save to sync/` exports.

---

## 7. Automated Tests

- `src/lib/md5-hash.test.ts` — RFC 1321 vectors, multi-chunk streaming, Blob chunking.
- `src/lib/cross-sync.test.ts` — `resolveLambdaPrepBase()`, `sync/` path and dated filename exclusions (`isSyncSystemPath`, `formatSyncArtifactTimestamp`), diff classification (`unchanged`/`download`/`replace`/`extra`, `"none"` scope safety, case-insensitive matching), and chronological log formatting.
- `src/lib/resource-sync.test.ts` — Drive tree manipulation, `computeSafeScopedPrefixes()` modes (`all`/`prefixes`/`none`), selection, token-bucket limiter, and MD5 audit.
