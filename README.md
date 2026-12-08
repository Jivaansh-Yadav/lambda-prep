<div align="center">

<img src="https://capsule-render.vercel.app/api?type=waving&color=0:04070f,55:101c33,100:3b82f6&height=235&section=header&text=%CE%9B%20Lambda%20Prep&fontSize=44&fontColor=eaf2ff&fontAlignY=40&desc=Four%20classes.%20One%20catalogue.%20A%20pipeline%20that%20refreshes%20itself.&descSize=17&descAlignY=62&animation=twinkling" alt="Lambda Prep" width="100%">

<img src="https://readme-typing-svg.demolab.com?font=JetBrains+Mono&weight=500&size=19&duration=3200&pause=900&color=60a5fa&center=true&vCenter=true&width=760&lines=ICSE%209%2C%20ICSE%2010%2C%20ISC%2011%2C%20ISC%2012%20%E2%80%94%20CISCE%20and%20community;Ratings%2C%20views%2C%20downloads%20and%20shares%20in%20Postgres;A%20GitHub%20Actions%20refresh%20you%20can%20watch%20step%20by%20step" alt="Typing animation" />

<br />

<a href="https://lambda-prep.pages.dev"><img src="https://img.shields.io/badge/Live-lambda--prep.pages.dev-3b82f6?style=flat-square&labelColor=04070f" alt="Live site" /></a>
<img src="https://img.shields.io/badge/License-proprietary-64748b?style=flat-square&labelColor=04070f" alt="Proprietary" />
<img src="https://img.shields.io/badge/Stack-TanStack%20Start%20%2B%20React%2019-60a5fa?style=flat-square&labelColor=04070f" alt="TanStack Start and React 19" />
<img src="https://img.shields.io/badge/Data-Neon%20Postgres-38bdf8?style=flat-square&labelColor=04070f" alt="Neon Postgres" />
<img src="https://img.shields.io/badge/Host-Cloudflare%20Pages-f6821f?style=flat-square&labelColor=04070f" alt="Cloudflare Pages" />

</div>

<br />

<div align="center">

<sub><b>Public site, proprietary source.</b> <a href="https://lambda-prep.pages.dev">lambda-prep.pages.dev</a> is the product; this repository is the code behind it. The README is the summary — every subsystem has a page in the <a href="https://github.com/Jivaansh-Yadav/lambda-prep/wiki">wiki</a>, and the wiki source is versioned in <code>wiki/</code>.</sub>

</div>

---

## What it is

Lambda Prep is a study-resource portal for **ICSE 9, ICSE 10, ISC 11 and ISC 12**. Each class carries two separate catalogues — **CISCE** (what the board publishes) and **Community** (what students contribute) — on one shared Drive root. Chapter video lessons live on the separate **Doxxmarks** site, which every "Open Doxxmarks" link opens with `utm_source=lambda-prep` and `utm_medium=lp` (site chrome) or `utm_medium=class-hub` (class pages) so its traffic can be traced back to the exact entry point.

Every file has a rating, a view count, a download count and a share action that persist across sessions. The landing page ranks **Editor's Choice** from those ratings rather than a hand-written list, so the top of the homepage follows what students actually open.

Content is not uploaded by hand. A **GitHub Actions run** (dispatched from the admin panel) re-crawls Google Drive, rebuilds every JSON dataset, and commits the result. The admin panel can trigger the same run and shows it progressing **category by category** while it happens.

---

## The routes

| Route | What it does |
| --- | --- |
| `/` | Landing page: four class cards, Editor's Choice, per-class counts |
| `/classes/$classId` | One class, its two catalogues, subjects in Featured-first then A–Z order |
| `/resources` | Browse surface; `/resources/cisce` and `/resources/community` scope it |
| `/contribute` | Student submission form, plus contact and comment server functions |
| `/admin` | Passcode-gated dashboard: analytics, dataset pipeline, moderation |
| `/sitemap.xml` | Real route; a hand-kept entry table (path, priority, `lastmod`), `<loc>` built from `SITE_URL` |
| `/drive` | 302 → the public Google Drive root |
| `/github` | 302 → this repository |

---

## What is inside

- **Editor's Choice** — computed from per-file ratings; no curation list to rot.
- **Four engagement counters** — ratings, views, downloads, shares, each with its own server function so a noisy counter cannot slow a rating down.
- **Virtualised grids** — `@tanstack/react-virtual`; a group can hold hundreds of files.
- **Fuzzy search** — Fuse.js, indexed per class rather than platform-wide.
- **Real media playback** — `@videojs/react` with an HLS source; lectures play in place.
- **Doxxmarks hand-off** — every lesson link leaves the app for `doxxmarks.pages.dev` with the active board, class and subject in the query string, tagged with UTMs; each click is logged to `outbound_clicks` and summarised in the admin panel.
- **Trending strip** — the five most-opened files in a subject, above its grid, filled by widening the window from today out to a week.
- **Passcode admin** — analytics on a 24h/7d/14d/30d/all-time/custom-date selector (24h by default) with sortable tables, resource activity on the same selector, a live pipeline tracker, Drive folder attachment, contribution and message moderation. Every section card's caveats sit behind its own ⓘ button, so the panels show data rather than prose.
- **Sortable activity lists** — ratings, views, shares and comments open on their timestamp, newest first, and every header toggles direction; a row with no timestamp sinks instead of pretending to be the epoch.
- **One clock** — chart axes, tooltips, table cells and the Drive file list all print IST from a single module (`time-labels.ts`), so two admins reading the same row see the same minute.
- **Scan codes** — the share popup draws a QR for the exact link it copies: rounded modules, the brand gradient, the λ mark knocked out of the centre, and a bundled encoder (`qr-code.ts`) rather than a QR dependency.
- **Bilingual UI** — one i18n module (`en-US`, `zh-CN`); no hardcoded strings in components.
- **Short links** — `/drive` and `/github`, handled both at the edge (`_redirects`) and in the SSR entry.
- **Docked footer** — pinned to the viewport bottom and out of the document flow, revealed on the last screen; the page never loses a strip of the viewport and the footer never jumps between a short page and a long one.

---

## The pipeline

`.github/workflows/update-resources.yml` runs every Monday on a cron and on demand from the admin panel. Every step name carries a `[Category]` tag, which is what turns a flat Actions log into the grouped progress view inside the dashboard.

```
[Setup]         checkout · node · python · Drive credentials · crawl deps
[Crawl]         generate-drive-json.js        → output/<class>/{cisce,community}.json
[Datasets]      transform-resources.py        → src/data/resources-*.json
                split-resources-dataset.py    → sharded datasets per subject
                sort-manifest-subjects.py     → Featured first, then A–Z
                count-resources.py            → resource-counts.json
[Commit]        drop credentials · diff summary · commit + push
```

Fail-fast by design: a failed crawl aborts before anything is transformed, so a dataset is never half-updated. A `concurrency` group stops two runs racing the same files, and a 30-minute job timeout stops a hung crawl burning the default six hours.

The dataset is entirely Drive-derived: `scripts/drive-crawl/generate-drive-json.js` walks the Drive root, `transform-resources.py` turns that into the shipped JSON. Nothing outside Drive feeds it.

---

## Stack

TanStack Start · React 19 · Vite 8 · Tailwind CSS 4 · `@neondatabase/serverless` over Neon Postgres · Nitro (Cloudflare target) · Vitest · Node + Python for the pipeline.

---

## Project structure

```
lambda-prep/
├── src/routes/                 # index · classes.$classId · resources[.cisce|.community]
│                               # contribute · admin · sitemap[.]xml
├── src/lib/                    # db · brand · i18n · redirects · workflow-progress
│                               # time-labels (IST formatters) · table-sort
│                               # qr-code + qr-art (share popup scan codes)
│                               # *-server.ts: admin, drive, github, ratings, views…
├── src/data/                   # resources-*.json · manifests · resource-counts.json
├── scripts/
│   ├── generate-all-resources.js     # local 5-step orchestrator
│   ├── drive-crawl/                  # Drive crawler
│   ├── transform-resources.py
│   ├── split-resources-dataset.py
│   ├── sort-manifest-subjects.py
│   └── count-resources.py
├── public/                     # _headers · _redirects · og · robots.txt
└── .github/workflows/          # update-resources.yml
```

---

## Run it

```bash
git clone https://github.com/Jivaansh-Yadav/lambda-prep.git
cd lambda-prep
bun install
bun run dev      # vite dev on :3000
bun run test     # vitest
bun run lint     # eslint (correctness)
bun run format   # prettier (layout, opt-in)
```

Needs `DATABASE_URL` (Neon) for counters, ratings and admin, plus `ADMIN_PASSCODE` to open `/admin` at all. Without them the catalogue still renders — counters and admin actions report "not configured" instead of crashing.

Cloudflare Web Analytics is on in production builds: `__root.tsx` injects the beacon with a built-in public site tag (`src/lib/cf-beacon.ts`). `VITE_CF_BEACON_TOKEN` overrides that tag, and `VITE_CF_BEACON_TOKEN=off` opts a build out — the setting a fork should use to stay out of this dataset. Development builds skip the beacon regardless, so local page views never land in the real site's numbers.

Lint and format are deliberately separate tools. ESLint is for correctness (hook dependencies, unused directives, server-only imports) and is what CI can gate on; Prettier owns layout and is run by hand, so a reflowed line can never fail the lint step.

## Deploy it

```bash
bun run build:pages    # cloudflare-pages preset → dist/ (_worker.js + static assets)
```

Cloudflare Pages: build command `bun run build:pages`, output directory `dist`, compatibility flag `nodejs_compat`. The plain `bun run build` stays on the `cloudflare-module` Workers target for other hosts.

Add `VITE_CF_BEACON_TOKEN` to the host's build environment only if the deployment should report to a *different* Web Analytics site than the default tag — a missing variable no longer means no beacon, because a silent beacon is invisible in the panel. Vite inlines `VITE_*` values at build time.

---

<div align="center">

## Documentation

<b>This README is the map. The wiki is the territory.</b> Pages live in the wiki and are versioned in <code>wiki/</code>; <code>scripts/push-wiki.sh</code> publishes them.

</div>

| Wiki page | Covers |
| --- | --- |
| [Architecture](https://github.com/Jivaansh-Yadav/lambda-prep/wiki/Architecture) | Request path, SSR entry, routing, data loading, error handling |
| [Resource-Pipeline](https://github.com/Jivaansh-Yadav/lambda-prep/wiki/Resource-Pipeline) | Every crawl/transform step, sharding rules, failure modes |
| [Doxxmarks-and-Revision-Notes](https://github.com/Jivaansh-Yadav/lambda-prep/wiki/Doxxmarks-and-Revision-Notes) | Why the lesson catalogue lives on a separate site, and the UTM contract on every link |
| [Admin-and-Analytics](https://github.com/Jivaansh-Yadav/lambda-prep/wiki/Admin-and-Analytics) | Passcode gate, KPIs, category-grouped run tracker |
| [Database](https://github.com/Jivaansh-Yadav/lambda-prep/wiki/Database) | Tables, counter semantics, cache tables, degraded mode |
| [Deployment](https://github.com/Jivaansh-Yadav/lambda-prep/wiki/Deployment) | Cloudflare Pages build, headers, env vars, DNS |
| [SEO-and-Short-Links](https://github.com/Jivaansh-Yadav/lambda-prep/wiki/SEO-and-Short-Links) | Canonical URL, sitemap route, OG images, `/drive` + `/github` |
| [Operations-Runbook](https://github.com/Jivaansh-Yadav/lambda-prep/wiki/Operations-Runbook) | The weekly and on-demand refresh, what breaks and how to fix it |
| [Contributing](https://github.com/Jivaansh-Yadav/lambda-prep/wiki/Contributing) | Local setup, conventions, test expectations |

---

<div align="center">

<sub>Proprietary source. No licence is granted for reuse, redistribution or deployment.</sub>

</div>

<img src="https://capsule-render.vercel.app/api?type=waving&color=0:04070f,55:101c33,100:3b82f6&height=110&section=footer&reversal=true" alt="" width="100%">
