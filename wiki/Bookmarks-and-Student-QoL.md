# Bookmarks and Student QoL

Zero-account student utilities built to work even when D1 is offline or unconfigured — with optional privacy-safe aggregate analytics stored in Cloudflare D1.

## Bookmarks hub (`/bookmarks`)

Accessible from two places:
- **Header icon button** (`HeaderBookmarksButton` in `src/components/lambda-prep/shell.tsx`) — matches the round 34×34 footprint of search and theme toggle, displaying a compact badge with the unique saved-file count.
- **Continue studying strip** (`src/components/lambda-prep/continue-studying-strip.tsx`) — **My bookmarks** links directly to `/bookmarks`.

Capabilities on `/bookmarks`:
- **All bookmarks** view, **Progress collections** view (`Will do`, `In progress`, `Done` synced via `study-companion.ts` & `progress-collections.ts`), and custom label sidebar (default labels: `Pre-boards`, `Revision`).
- Lazy full-library shard lookup only triggers when opening **Progress collections** or when unbookmarked progressed files exist (keeping cold `/bookmarks` loads fast).
- Inline downward hover/focus reveal (`BookmarkExpandableRow`) fetching compact view, comment, and rating counts on demand.
- Full label management: create, inline rename, and delete (with inline confirmation — no browser alert/confirm popups).
- Search across file names, class labels, and assigned label names.
- Inline **Labels** popover on every bookmark row to toggle multiple labels with checkmarks or add a new label on the fly.
- **Share single label** or **Share all**, with a built-in **Copy** button beside the generated link.
- **Backup JSON** download and **Import** panel supporting both pasted share links and `.json` backup restoration (merges without duplicates).

## Resource label picker (`BookmarksPanel`)

Clicking the bookmark button inside `ResourceWatch` (`src/components/lambda-prep/resource-watch.tsx`) opens a focused, uncluttered dialog (`src/components/lambda-prep/bookmarks-panel.tsx`) showing only:
1. The clickable label list with multi-select checkmarks (`role="checkbox"`).
2. An inline **New label…** input directly below (creating a label automatically ticks and saves the active resource into it).
3. A subtle **Manage bookmarks →** link to `/bookmarks`.

## Persistent dual-layer storage (`src/lib/study-storage.ts`)

Why local bookmarks sometimes disappear in browsers: Safari's 7-day ITP limit on script-writable storage, disk-pressure eviction, cleared cache, or private browsing. To maximize durability without requiring user accounts:

- **Versioned `localStorage` + IndexedDB mirror**: Writes `{ v: 2, updatedAt, lists }` to `lp_study_lists_v2` (mirrored to `lp_study_lists_v1` for compatibility) AND asynchronously mirrors the same envelope to **IndexedDB** (`lambda-prep-study-db`, object store `kv`, key `study_lists_v2`).
- **Automatic hydration**: `hydrateStudyStorage()` compares `localStorage` and IndexedDB timestamps on mount, tab focus, and visibility change — restoring from IndexedDB if `localStorage` was wiped or older.
- **Live persistence checks (`checkStorageHealth()`)**: Actively tests `localStorage` writability, `IndexedDB` access, `navigator.storage.persisted()`, and `navigator.permissions.query({ name: 'persistent-storage' })`. Status updates automatically on page load, tab focus, `visibilitychange`, permission changes, or via the manual **Refresh / Sync** button inside the storage card.
- **No silent re-requesting**: Saving a bookmark never silently calls `navigator.storage.persist()`. Users opt in explicitly via **Request persistent storage**, respecting browser settings if they disable it.

States displayed on `/bookmarks`:
- `persisted` — **Persistent storage active**
- `best-effort` — **Standard browser storage** (with button to request persistent storage)
- `blocked` — **Storage disabled** (prompts JSON backup)
- `unsupported` — **Standard browser storage** (browser does not expose persistence controls)

## How share links work locally

Nothing is uploaded to a server or database. `exportStudyListShareUrl()` and `exportAllBookmarksShareUrl()` serialize labels and file entries into compact JSON, encode it as URL-safe base64, and attach it after `#`:

- Single label: `/bookmarks#study-list=<base64url>`
- All labels: `/bookmarks#bookmarks=<base64url>`

Because browsers do not send URL hash fragments to the server, recipients decode the list entirely client-side and import a merged copy into their own local storage without affecting the sender's bookmarks. Legacy `#study-list=` links landing on `/` or class hubs are also detected by `ContinueStudyingStrip`, which imports and redirects to `/bookmarks`.

## Bookmark analytics (Cloudflare D1)

`src/lib/bookmarks-server.ts` records **privacy-safe aggregate counters** (no personal lists or user IDs):
- `resource_bookmarks` — per-file `save_count`, `unsave_count`, `last_bookmarked_at`
- `bookmark_daily_stats` — daily IST rollup of `saves`, `unsaves`, `labels_created`, `share_links_created`, and `imports`

All writes are rate-limited, parameterized, fire-and-forget, and silently no-op if the migration has not been applied yet — bookmarking never breaks.

## Continue studying strip

Tracks up to 8 recently opened files (`lp_recently_viewed_v1`) with optional last-page state, displayed on `/` and `/classes/$classId`.

## Exam countdown & Timetables (`/timetables`)

`TimetableHubBadge` and `/timetables/$examSlug` tie directly into the ICSE 2027 & ISC 2027 exam schedules (`src/lib/timetables.ts`), showing days left per subject with quick resource links.

## Inline “Report an issue”

`ReportIssueModal` (`src/components/lambda-prep/report-issue-modal.tsx`) lets students flag broken links, wrong papers, typos, or missing pages right from any resource preview using Lambda Prep's styled Radix `Select` component, with the Drive `file_id`, `file_name`, `class_label`, and `page_url` pre-attached. Submissions write to `resource_issues` via `src/lib/resource-issues-server.ts` and appear in both the Admin Overview **Reports** card and the full **Reports** tab.
