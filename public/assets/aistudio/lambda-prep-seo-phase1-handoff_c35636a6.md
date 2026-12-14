# Lambda Prep — SEO Phase 1 build brief

Hand this whole file to the Lambda Prep dev agent as the task prompt.

---

## Goal

Lambda Prep has 7,795 study files but only 9 indexable URLs. Resources only exist inside filter-querystring list views (`/resources/cisce?class=icse-10&subject=physics`) and `/sitemap.xml` is a hand-kept array. Phase 1 gives every class × subject its own **server-rendered, crawlable page** and makes the sitemap **generated from the data**.

Deliverables, in order:

1. A subject hub route: `/classes/$classId/$subjectSlug`
2. A helper module `src/lib/subject-hub.ts` behind it
3. A generated sitemap that includes every hub
4. Class hub subject cards: the card links to the hub, a small button beside/on the card keeps the existing quick-links popup
5. `robots.txt` hardening
6. Unit tests + a green lint/test/typecheck/build

Non-goals (Phase 2, do not attempt now): per-resource pages, slug/description enrichment of the data pipeline, JSON-LD for individual files, the date-sheet page. On hub pages, each resource links **outbound to Drive** (`https://drive.google.com/file/d/<id>/view`), which is what the app already does when a user opens a file.

## Decisions already made — implement as written, don't reopen

- Hubs list resources as outbound Drive links; no per-file routes yet.
- 60 resources per page, `?page=N`; page 1 is the bare path with no query string.
- A hub is indexable only if it has ≥ 5 resources; below that it's still served, with `noindex, follow`, and left out of the sitemap.
- Descriptions are generated from the counts and real kinds/years in the data — never claim a kind that isn't there.
- One sitemap file, no sitemap index, no query-string URLs in it, `<loc>` always from `SITE_URL`.
- The class hub keeps its popup. The subject card body becomes a `<Link>`; a separate icon button opens the popup.
- The hub page still carries the "More for this subject" links as plain text links — the popup is a shortcut, the page must not depend on JS to reach those destinations.

## House rules

- Stack: TanStack Start 1.169 + React 19 on Cloudflare Workers. File-based routing in `src/routes/` (`classes.$classId.$subjectSlug.tsx` → `/classes/$classId/$subjectSlug`; `$` for dynamic segments, never `{}`). `src/routeTree.gen.ts` is generated — do not edit it by hand; it refreshes when the dev server or build runs.
- No new dependencies. Reuse `Button`, `lucide-react` icons, `DoxxmarksLink`, `BackLink`, `useI18n` (`t()`), and the existing `pageHead()` helper.
- UI strings go in the `en` dictionary in `src/lib/i18n.tsx` and are read with `t('key')` — do not hardcode copy in JSX.
- Styles live in the single `src/styles.css`; add new rules there using the existing CSS variables and `tone-*` classes. Reuse `.subject-grid`, `.subject-card`, `.resource-file-card`, `.eyebrow`, `--muted-foreground`, `--primary` where they fit.
- `tsconfig` is strict: `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `noPropertyAccessFromIndexSignature`. Optional props/params need explicit `| undefined`; array indexing yields `T | undefined`.
- Never emit `?class=…&subject=…` URLs from the sitemap. Sitemap `<loc>` must be built from `SITE_URL` in `src/lib/lambda-prep.ts`, never from the request `Host` header (that comment already lives in `src/routes/sitemap[.]xml.ts` and the rule stays).
- Do not modify anything under `src/data/` (that is the Monday crawl's output).
- Commands: `bun run lint`, `bun run test` (vitest), `bunx tsc --noEmit`, `bun run build`, `bun run dev` (port 3000).

## What the data layer already gives you

From `src/lib/resources-data.ts` (all async, module-cached, safe to call from a route `loader`):

| Function | Returns |
| --- | --- |
| `loadResourceManifest(source, classSlug)` | `{ subjects: [{ subject, slug, count }], miscCount }` |
| `loadResourceSubject(source, classSlug, subject)` | `{ subject, items: ResourceItem[], editorFolders?: ResourceFolderNode[], editorFoldersGroup?: string }` |
| `flattenFolderFilesWithPath(folder)` | `Array<{ item: ResourceItem; folderPath: string[] }>` |
| `getFileKind(name)` / `FILE_KIND_LABEL` | `'pdf' \| 'docx' \| 'xlsx' \| 'pptx' \| 'image' \| 'other'` + labels |
| `hasResourceDataset(source, classSlug)` | boolean — whether that class has any data for the source |

- `source` is `'cisce' | 'community'`. Both hold real data for all four classes; `community/icse-10` is the big split dataset (12 subjects, 600-ish files each), the rest are monolithic.
- `ResourceItem` = `{ name, id, group, mimeType?, createdTime?, modifiedTime?, size? }`. `id` is the Drive file id; `group` is the display bucket ("General", "Prelims", "2024", …).
- Subject slugs come from `slugify(name)` (lowercase, non-alnum → `-`) — the manifest already ships `{ subject, slug }` pairs, so **match the hub's `subjectSlug` against `manifest.subjects[].slug`** rather than re-deriving.

From `src/lib/lambda-prep.ts`:

- `classes` — `[{ slug, grade, roman, board, label, description, icon, tone }]` for `icse-9`, `icse-10`, `isc-11`, `isc-12`.
- `classSeoDescriptions` — per-class meta descriptions.
- `findSubjectMeta(name)` — icon + tone for a subject, tolerant of case/prefix differences; may return `undefined`.
- `sortBySubjectOrder(items)` — puts subjects in the registry's order.
- `pageHead(title, description, path)` — returns `{ meta, links: [{ rel: 'canonical', href }] }`, title becomes `Lambda Prep | ${title}`. Use this for the hub's `head`; do not hand-roll canonical/OG tags.
- `SITE_URL`, `OG_IMAGE`.

Drive link convention (already used in `resource-watch.tsx`):
`https://drive.google.com/file/d/${id}/view`.

---

## Task 1 — `src/lib/subject-hub.ts`

A pure, testable module (no React) exporting:

```ts
export interface HubResource {
  id: string;
  title: string;            // item.name with the extension stripped
  fileName: string;         // item.name verbatim
  kind: FileKind;           // getFileKind(name)
  source: 'cisce' | 'community';
  group: string;            // display bucket: folderPath.join(' · ') or getGroupLabel(item.group)
  sizeLabel: string | null; // formatFileSize(Number(item.size)) when size is numeric
  modifiedTime: string | null;
  url: string;              // https://drive.google.com/file/d/<id>/view
}

export interface SubjectHubData {
  classSlug: string;
  subjectSlug: string;
  subject: string;          // canonical display name, e.g. "Physics"
  board: 'ICSE' | 'ISC';
  grade: string;
  resources: HubResource[]; // deduped by id, ordered: cisce first, then community, each in group order
  total: number;
  counts: { cisce: number; community: number };
  indexable: boolean;       // thin-content gate, see below
  description: string;      // SEO sentence, unique per hub
}

export function slugify(name: string): string;

export async function loadSubjectHub(classSlug: string, subjectSlug: string): Promise<SubjectHubData | undefined>;

export function describeSubjectHub(input: { board: string; grade: string; subject: string; counts: { cisce: number; community: number }; years: string[]; kinds: string[] }): string;

export function subjectHubJsonLd(hub: SubjectHubData): Record<string, unknown>;

export async function listSubjectHubPaths(): Promise<Array<{ path: string; lastmod: string }>>;
```

Rules:

- **Loading**: for each of `['cisce', 'community']`, read `loadResourceManifest(source, classSlug)`; find the entry whose `slug === subjectSlug` (fall back to `slugify(subject) === subjectSlug` for slugs not in a manifest). Skip sources with no manifest. Load that subject with `loadResourceSubject(source, classSlug, entry.subject)`. Collect `items` plus every file from `editorFolders` (via `flattenFolderFilesWithPath`), tagging those with their folder path as `group`. If neither source has the subject, return `undefined`.
- **Dedupe** by `id` (the same file can be in both feeds). Keep the `cisce` copy.
- **Titles**: strip the file extension only. Do not title-case or invent words — `"AEA PHYSICS PRELIMS 2.pdf"` stays `"AEA PHYSICS PRELIMS 2"`.
- **Order**: `cisce` resources first, then `community`; within each, group buckets in order of first appearance in the data (`groupItems` in `resources-data.ts` already implements the grouping rule — reuse or mirror it). Do not sort alphabetically by filename; upload order is meaningful ("Prelims 1", "Prelims 2").
- **SEO description** — one real sentence per hub, written from the data, and *different for every hub*. Requirements:
  - mention the board + class + subject in full (`ICSE Class 10 Physics`),
  - mention the total count and a split by collection (`"412 community papers and 38 official CISCE files"`),
  - name up to three kinds actually present by scanning titles/folders for `prelims`, `specimen`/`SQP`, `past year`/`PYQ`, `notes`, `worksheet`, `syllabus`, `question bank` — never claim a kind that is not in the data,
  - mention the most recent year found in the data if any can be detected from `group`/title (`/\b(20\d{2})\b/`),
  - 140–160 characters, plain English, no "Discover" / "Explore" / "Unlock" filler, no exclamation marks, ends with a full stop.
  - Example shape: `ICSE Class 10 Physics study material: 412 community papers and 38 official CISCE files, including prelims papers, specimen papers and syllabus documents up to 2026.`
  - Because descriptions must never collide between hubs, the count+subject tuple is the thing that makes them unique — do not strip it out for brevity.
- **Thin-content gate**: `indexable = total >= 5`. A hub with fewer than 5 resources is still served (200, its heading and the few links) but gets `noindex, follow` in its head and is omitted from the sitemap.
- **JSON-LD** for a hub: `@type: "CollectionPage"`, `name`, `url` (`${SITE_URL}/classes/${classSlug}/${subjectSlug}`), `description`, `isPartOf: { "@type": "WebSite", name: "Lambda Prep", url: SITE_URL }`, `about: { "@type": "Thing", name: subject }`, and `mainEntity` an `ItemList` with `numberOfItems: total` and an `itemListElement` array of `ListItem`s (`position`, `name`, `url`) for the first 100 resources. Plus a separate `BreadcrumbList` (`Lambda Prep` → class hub → subject hub) — return a JSON-LD `@graph` array containing both.
- **`listSubjectHubPaths()`**: iterate `classes`, union the subject slugs present in either source's manifest (match and take the manifest's `slug`/`subject`), skip ones below the thin-content gate, and return `{ path: '/classes/<classSlug>/<subjectSlug>', lastmod }`. `lastmod` = the most recent `modifiedTime` seen among that subject's files, as `YYYY-MM-DD`; fall back to today's date if no timestamps exist. `path` is path-only — the sitemap route prepends `SITE_URL`.

> Memory note for `listSubjectHubPaths`: it is called once per sitemap request. Keep results in a module-level cache with a 1-hour TTL (object `{ at: number; value: … }`), and `Promise.all` the classes rather than looping serially.

## Task 2 — route `src/routes/classes.$classId.$subjectSlug.tsx`

```ts
export const Route = createFileRoute('/classes/$classId/$subjectSlug')({
  validateSearch: (s): { page?: number } => ({ page: typeof s['page'] === 'number' ? s['page'] : undefined }),
  loader: async ({ params }) => { /* loadSubjectHub; throw notFound() if undefined */ },
  head: ...,
  component: ...,
});
```

- `loader`: must be `async`, call `loadSubjectHub(params.classId, params.subjectSlug)`, `throw notFound()` when it returns `undefined` (also when the class slug is not in `classes`). Return the hub data.
- `head`: `pageHead(title, description, path)` where
  - `path = \`/classes/${params.classId}/${params.subjectSlug}\`` (never with `?page=`),
  - `title = \`${subject} — ${board} Class ${grade} Notes, Papers & PDFs\``,
  - `description = hub.description`.
  Add `{ name: 'robots', content: 'noindex, follow' }` to the returned `meta` array when `!hub.indexable` (spread the `pageHead(...)` result and append, don't replace).
  Add the JSON-LD via `scripts: [{ type: 'application/ld+json', children: JSON.stringify(subjectHubJsonLd(hub)) }]`. If the installed router's `head` typing rejects `children`, render the JSON-LD as `<script type="application/ld+json" dangerouslySetInnerHTML={{ __html: … }} />` inside the component instead and leave a one-line comment saying why.
- **Layout** (server-rendered; every resource link must be a real `<a href>`, present in the HTML with JS off):
  1. `<BackLink>` to `/classes/$classId` with the text `ICSE Class 10`.
  2. `<p className="eyebrow">{board} · Class {grade}</p>` and `<h1>{subject}</h1>`.
  3. Intro paragraph = `hub.description`, plus a small stats row: total, community count, CISCE count.
  4. Grouped resource list. Each entry: `<a href={r.url} target="_blank" rel="noopener noreferrer" className="resource-file-card tone-…">` containing an icon by `r.kind` (`FileText` for pdf, etc.), the title, and a meta line of `FILE_KIND_LABEL[r.kind] · r.sizeLabel` plus a provenance word (`CISCE` or `Community`) so a student can tell official papers from shared ones. Show the group heading (`<h2>`) between groups.
  5. **Pagination**: 60 resources per page, `?page=N` (1-based; clamp invalid values; `page=1` is the canonical no-param URL — links to page 1 must use the bare path with no `?page=`). Prev/next are `<Link>`s with `search={{ page: n }}`; keep them crawlable (`rel="prev"`/`rel="next"` on the anchors). All groups are paginated as one flat ordered list — do not paginate per group.
  6. "More for this subject" section with plain links to the three destinations the subject dialog offers, pre-filtered to this class + subject:
     - `DoxxmarksLink` (`entry="class-hub"`, `board`, `classSlug`, `subject`) — external classes,
     - `<Link to="/resources/community" search={{ class: classSlug, subject }}>` — community resources view (with its search/filter UI and in-app viewer),
     - `<Link to="/resources/cisce" search={{ class: classSlug, subject }}>` — official CISCE view.
  7. A sibling-subject strip: links to the other hubs in the same class (from `manifest.subjects`), so hubs are linked to each other and not only from the class hub.
- Do not add a canonical or OG tags by hand — `pageHead` has them.
- Hydration: the loader data is the page's only data source; do not re-fetch resources in a `useEffect`.

## Task 3 — generated sitemap in `src/routes/sitemap[.]xml.ts`

Keep the file's existing comment about deriving `<loc>` from `SITE_URL`. Replace the hand-kept `SITEMAP_ENTRIES` with:

- `STATIC_ENTRIES` — the 5 non-class pages currently listed (`/`, `/resources`, `/resources/cisce`, `/resources/community`, `/contribute`) with the same priorities, plus one entry per class hub (`/classes/icse-9` … `/classes/isc-12`, priority 0.8). Keep their existing `lastmod` values.
- **Subject-hub entries**: `await listSubjectHubPaths()` → `{ path, priority: '0.7', lastmod }`.
- Sort the final list: static first (in declaration order), then hubs by class order then subject name.
- Make the `GET` handler `async`; it already is. Keep `Content-Type: application/xml; charset=utf-8`, the `<?xml-stylesheet … sitemap.xsl?>` prolog, and `Cache-Control: public, max-age=3600`.
- Do **not** add a sitemap index or child sitemaps in this phase — ~55 URLs fits comfortably in one file (limits are 50,000 URLs / 50 MB).

## Task 4 — class hub: card links to the hub, side button opens the popup

In `src/routes/classes.$classId.tsx`, turn each subject card into a link **plus** a sibling icon button:

```tsx
<div className="subject-grid">
  {available.map(subject => (
    <div key={subject.name} className="subject-card-wrap">
      <Link
        to="/classes/$classId/$subjectSlug"
        params={{ classId: current.slug, subjectSlug: slugify(subject.name) }}
        className={`subject-card tone-${subject.tone}`}
      >
        <span className="subject-icon"><subject.icon size={28} strokeWidth={1.6} /></span>
        <span className="subject-name">{subject.name}</span>
        <span className="subject-link">{t('hub.exploreSubject')} <ArrowUpRight size={14} /></span>
      </Link>
      <Button
        variant="ghost"
        size="icon"
        className="subject-card-more"
        aria-label={t('hub.quickLinks').replace('{subject}', subject.name)}
        onClick={() => setSelected(subject.name)}
      >
        <Ellipsis />
      </Button>
    </div>
  ))}
</div>
```

Rules:

- The `<Link>` is the card; keep the inner markup exactly as it is now. `slugify` must come from `src/lib/subject-hub.ts` (single source of truth — do not duplicate the regex).
- The button is a **sibling** inside `.subject-card-wrap`, never nested inside the `<Link>` (nested interactive elements break keyboard and screen-reader use, and the HTML is invalid).
- The existing popup (`selected` state, `ModalRoot`, `ModalSurface`, `ModalTitle`, the three `dialog-path-card` links, `BackLink`-style close button) stays exactly as it is; only its trigger changes from the card itself to this button. `onClick={() => setSelected(subject.name)}`.
- Add key `hub.quickLinks`: `'Quick links for {subject}'` in `en` in `src/lib/i18n.tsx`. `t()` has no interpolation — do the `.replace` in the component as shown.
- CSS in `src/styles.css`:
  - `.subject-card-wrap { position: relative; display: flex; }` and the anchor `.subject-card { text-decoration: none; color: inherit; width: 100%; padding-right: 44px; }` so the card looks identical to the old button (it was a `<button>` before — check `a.subject-card` inherits no underline/blue and keeps the same hover as `.subject-card:hover`).
  - `.subject-card-more { position: absolute; top: 6px; right: 6px; width: 40px; height: 40px; min-width: 40px; min-height: 40px; color: var(--muted-foreground); }` — 40px minimum so it is a comfortable touch target, and it must be reachable by Tab with a visible focus ring.
  - Check on a narrow (360px) viewport that the button does not cover the subject name; the `padding-right` above is what buys the space.
- Nothing else in the class hub changes: stream tabs, search box, empty state and the `hub.*` i18n keys all stay.
- Keep the popup's existing behaviour if you can keep it cheaply, **plus** one addition: inside the popup, above the "Classes" group, a first card linking to the new hub page for the selected subject (`<Link to="/classes/$classId/$subjectSlug" params={{ classId: current.slug, subjectSlug: slugify(selected) }} onClick={() => setSelected(null)}>`, i18n key `hub.detail.hubTitle` / `hub.detail.hubText`, e.g. "Open subject page — All papers and notes for this subject, in one list."). It makes the new page discoverable from the popup too.

## Task 5 — `public/robots.txt`

Under the `User-agent: *` block, before its `Allow: /`, add:

```
Disallow: /admin
Disallow: /auth/
```

Keep every existing line including the `Sitemap:` line. (Put the two `Disallow` lines under `User-agent: *`, not under Googlebot, so they apply to every crawler.)

## Task 6 — i18n keys and styles

- Add to `en` in `src/lib/i18n.tsx` (names are suggestions, keep the `hub.`/`subjectHub.` prefix style):
  `hub.quickLinks` ("Quick links for {subject}"), `hub.detail.hubTitle` / `hub.detail.hubText`, `subjectHub.moreForSubject`, `subjectHub.prevPage`, `subjectHub.nextPage`, `subjectHub.otherSubjects` ("Other subjects in this class"), `subjectHub.openResource` ("Open in Drive" — used as the link's `aria-label` suffix), `subjectHub.pageOf` ("Page {page} of {total}").
- CSS: add `.hub-page`, `.hub-head`, `.hub-stats`, `.hub-group`, `.hub-pager` in `src/styles.css` matching the existing `.class-hub` / `.subject-grid` visual language (contained max-width, same spacing scale, `var(--border)`, `var(--muted-foreground)`). Responsive: one column under 720px. Do not redesign existing components; scope new rules to the new class names.

## Task 7 — tests

Add `src/lib/subject-hub.test.ts` (vitest, `import { describe, expect, it } from 'vitest'`). Cover at least:

1. `slugify` matches the data layer's rule for real subject names (`"History & Civics"` → `history-civics`, `"Literature in English"` → `literature-in-english`).
2. `describeSubjectHub` produces different strings for two different subjects, includes board/class/subject/counts, never mentions `specimen` when `kinds` has none, and is 140–160 chars for a typical input.
3. `loadSubjectHub('icse-10', 'physics')` returns `total > 100`, `indexable === true`, resources deduped by id, every `url` starts with `https://drive.google.com/file/d/` and ends with `/view`, and titles have no `.pdf` suffix.
4. `loadSubjectHub('icse-10', 'does-not-exist')` → `undefined`.
5. `listSubjectHubPaths()` includes `/classes/icse-10/physics`, paths have no `?`, and every `lastmod` matches `/^\d{4}-\d{2}-\d{2}$/`.

(These load the real bundled JSON — they are fast because the loaders are module-cached; keep the tests inside one file so the cache is shared.)

Then run, and make all four clean:

```
bun run lint
bunx tsc --noEmit
bun run test
bun run build
```

## Manual acceptance checks

Run `bun run dev`, then:

1. `curl -s http://localhost:3000/classes/icse-10/physics | grep -o 'drive.google.com/file/d/[a-zA-Z0-9_-]*' | wc -l` → at least 60 (the first page is server-rendered).
2. Same URL with `| grep -c '<h1'` → 1, and the `<title>` contains `Physics` and `ICSE Class 10`.
3. `curl -s http://localhost:3000/classes/icse-10/physics?page=2` → 200 and a different first filename than page 1.
4. `curl -s -o /dev/null -w '%{http_code}' http://localhost:3000/classes/icse-10/not-a-subject` → 404.
5. `curl -s http://localhost:3000/sitemap.xml | grep -c '/classes/icse-10/'` → the number of ICSE 10 hubs (> 8). No `?` appears anywhere inside `<loc>` values.
6. On `/classes/icse-10`, in the raw HTML: a subject card is an `<a href="/classes/icse-10/physics">` **and** the quick-links button is a sibling of that anchor, not inside it. In the browser: clicking the card navigates to the hub; clicking the icon button opens the popup and does not navigate. Tab to the button and press Enter — it opens with the keyboard.
7. View source on a hub: exactly one `<link rel="canonical">` pointing at the bare path (no `?page`), and one `application/ld+json` block that parses (`JSON.parse` on the block) with `CollectionPage` and `BreadcrumbList`.
8. DevTools console on `/classes/icse-10/physics`: no hydration mismatch warnings.

## Suggested commit

One commit, message:

```
SEO Phase 1: server-rendered subject hub pages and a generated sitemap

Add /classes/:classId/:subjectSlug — a crawlable, server-rendered list of
every resource in a class subject (CISCE + community), grouped, paginated
60 per page, with unique per-hub descriptions and JSON-LD. Subject cards on
the class hub now link to it; a quick-links button beside each card still
opens the subject dialog, which also links to the new hub page.

/sitemap.xml is generated from the manifests instead of hand-kept: static
pages, class hubs and every subject hub above the thin-content gate.
robots.txt now disallows /admin and /auth/.
```

Report back with: files changed, the four command results, and the output of acceptance checks 1, 5 and 7.
