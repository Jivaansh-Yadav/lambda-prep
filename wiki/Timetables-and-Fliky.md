# Timetables, Fliky & Interactive Experience

This guide covers the **2027 Examination Timetables**, the **handmade pastel poster PDF & `.ics` exports**, **Fliky** (the floating study companion), the **New Year 2027 popup**, interactive card spotlighting, and tactile UI feedback.

## 1. Exam Timetables (`/timetables` & `/timetables/$examSlug`)

- Supports **ICSE 2027 (Class 10)** and **ISC 2027 (Class 12)** official CISCE schedules.
- **Mandatory Subject Selection**: Opening a timetable page prompts students to select their subjects until at least one selection is saved (so personalized gap-day planning and exports always reflect their real papers).
- **Exact CISCE Time Parsing (`src/lib/timetables.ts`)**:
  - CISCE uses dotted strings like `"10:15 a.m."`, `"9:00 a.m."`, and `"2:00 p.m."`.
  - Shared pure helpers — `parseTimetableStartTime`, `parseExamStartEpochMs` (strict IST `+05:30`), and `parseExamDurationMinutes` — power the countdown strip, exam planner cards, `.ics` calendar export, Fliky's Exam tab, and the Timetable Announcement modal consistently.
- **High-Contrast Gap-Day Badges (`src/styles.css`)**:
  - Tight gaps (`≤2 days`): deep crimson with white text in light mode; soft coral-rose with deep maroon ink in dark mode.
  - Caution gaps (`3 days`): rich amber with white text in light mode; warm golden yellow with dark amber-brown ink in dark mode.
  - Normal gaps (`4+ days`) and `First` badge follow theme-aware primary colors.
- **Collapsible Hover-Expand Action Buttons**:
  - Desktop shows compact `40×40` icon-only pills (`Edit subjects (N)`, `Export .ics`, `Download Personalized Timetable`, `View Official Timetable PDF`) that smoothly expand to reveal full labels on `:hover` / `:focus-visible`.
  - Touch/mobile devices (`@media (hover: none), (max-width: 640px)`) keep labels visible directly.
- **Consistent Export Naming**:
  - PDF Poster: `ICSE Boards 2027 - Personalized Timetable.pdf` (or `ISC`)
  - Calendar: `ICSE Boards 2027 - Personalized Timetable.ics` (or `ISC`)

## 2. Handmade Pastel Wall Poster PDF (`src/lib/timetable-pdf-export.ts`)

- Pure layout engine (`src/lib/timetable-poster-layout.ts`) groups up to **10 papers** onto a single printable A4 wall poster (`1240×1754` logical @ `scale=2` → `2480×3508px`), adding an *Exams Complete!* companion card if odd, or paginating cleanly across 8-card pages for larger schedules.
- Features pastel watercolor blooms, dot-grid paper, double dotted border, washi-tape corners, hand-drawn doodles, slightly tilted gradient paper cards with check-off boxes, a serpentine dotted Bézier connecting path with floating gap-day pills, and **Fliky** beside a dotted speech-cloud motivational quote footer.
- **Font Pairing**: `MondayFeelings.ttf` lacks ink outlines for digits and punctuation, so `splitHandRuns` renders alpha runs in `Monday Feelings` and digit/punctuation runs in bold rounded `DM Sans`.

## 3. Fliky Study Companion (`src/components/lambda-prep/dynamic-island.tsx`) & Fliky-Talkie (`/fliky-talkie`)

- Floating mascot button opening a unified **3-tab panel** (`Exam`, `Focus`, `New`) plus **Fliky-Talkie** mode:
  - **Exam**: Shows **both ICSE and ISC** next-paper countdowns using exact CISCE IST timestamps, **enlarged bold flip tiles** (`21–24px` tabular numerals with subtle inner glass edge and high WCAG contrast), a **Timetable →** button merged directly inside each board card (saving vertical space), and the daily study goal bar.
  - **Focus**: Pomodoro flip timer (`25/5`, `50/10`, `15/3`, plus a persistent **Custom** focus/break preset using compact `+`/`−` `DigitStepper` controls saved in `localStorage`), sound toggle, auto-pause on tab hide/scroll, and reset control.
  - **New**: Scrollable feed showing files grouped from the **last two Drive crawl updates** (via `groupRecentCrawlUpdates()` in IST from static client-side JSON shards — zero D1 or server function calls). Clicking **View all N files** or **Browse all crawl updates** opens **`CrawlUpdatesModal`** (`src/components/lambda-prep/crawl-updates-modal.tsx`) displaying up to **6 recent crawl batches** with complete scrollable file lists, **IST date & time** per batch and per file, batch filter pills, client-side search, and direct file links. Also shows **`localStorage`-cached personal status notifications** (`src/lib/student-notifications-server.ts`, 10-min TTL) for contribution decisions, team replies, and issue report updates (only fetched when the browser has prior inbox activity).
- **Panel Heights**: The **Talkie** chat panel is taller (`396px`) for comfortable reading, while the three utility tabs (**Exam**, **Focus**, **New**) lock to a single shorter equal height (`292px`) so tab buttons never jump vertically.
- **Fliky-Talkie (`/fliky-talkie` & `/fliky-talkie/pdf` — `src/components/lambda-prep/ai-chat-panel.tsx`)**:
  - **Consistent Page Width**: `/fliky-talkie` uses the same `hub-page container` (`max-width: 1320px`) width and responsive padding as the home page.
  - **Streaming, Timeouts & Rate Limiting**: Uses SSE streaming (`stream: true`) with a **30s student request timeout** (preserving partial replies on timeout/drop), a **30-min in-memory quick-notes answer cache** (`src/lib/ai-answer-cache.ts`), and per-user surge guards (`12/min`, `80/hr`, `1` concurrent stream in Worker memory).
  - **Official CISCE Library & Doxxmarks Grounding**: Automatically searches `src/data/resources-cisce-*.json` (`src/lib/cisce-rag-server.ts`), downloads & extracts readable text from matching official text-only CISCE PDFs (2.4 MB cap, Cloudflare-Workers-safe `DecompressionStream`), and matches **ICSE/ISC Classes 9–12 Doxxmarks topics** (`src/lib/doxxmarks-topics.ts`) — surfacing both in the **Sources** bar alongside priority-ordered **SearXNG** web search (`shrt.win` first). Casual greetings and site controls (`isCasualOrSiteControlQuery()`) skip library searches and unnecessary `"Going to the library…"` steps even when a PDF is open.
  - **Prompt Starters & Button-Styled Links**: Offers **28** curated starters (`src/lib/fliky-starters.ts`) covering study tasks plus direct site navigation/controls (timetable, theme toggle, bookmarks, offline library, focus timer, doodles). All internal and external links in chat responses render as accessible **`.lp-ai-link-btn`** buttons showing the link title and icon.
  - **GenUI, Safe Action Guard, Mermaid Fallback & Client-Side Pyodide PDFs**: Renders interactive ```` ```quiz ````, ```` ```flashcard ````, and allowlisted ```` ```action ```` cards (`src/lib/ai-genui.ts`). Routes use an exact/class-slug allowlist, and **`navigate` actions are never auto-executed** (and stripped on PDF-generator replies) to eliminate accidental 404 redirects. Mermaid flowcharts pass through `sanitizeMermaidCode()` (`src/lib/ai-flowchart.ts`) and fall back seamlessly to a pure-React SVG flowchart renderer (`ReactFlowchartFallback`) if Mermaid cannot parse the block. Requests for downloadable study sheets emit ```` ```pdf-py ```` blocks executed lazily client-side in **Pyodide** (`src/lib/pyodide-pdf-runner.ts`), cached locally for **30 days** (`fliky-generated-pdfs-v1`), previewed in a minimal canvas popup (`MinimalPdfPreviewModal`), and browsable/readable privately at `/fliky-talkie/pdf` (zero public analytics).
  - **Responsive Gemini-Style Sidebar Drawer**: Shows sidebar by default on desktop (`>= 860px`) with toggle; starts hidden on mobile (`< 860px`) behind a persistent toggle button (`History (N)`) and dismisses on outside tap, swipe, or `Escape`.
  - **Doodles & Suppression**: Supports the floating handwritten study doodles toggle across student pages (including `/fliky-talkie` closing card), keeps only the compact doodle pen pill in the header on narrow mobile screens (`<= 640px`), and suppresses the angry Fliky GRR mood when toggling doodles inside `/admin` or on small-screen mobile headers.

## 4. New Year 2027 Popup & Queuing (`src/components/lambda-prep/new-year-2027-popup.tsx`, `src/lib/new-year-popup.ts`)

- Displays Fliky's New Year 2027 greeting, update highlights, and a **Doxxmarks** quiz-mode CTA tagged with UTM parameters (`utm_source=lambda-prep`, `utm_medium=popup`, `utm_campaign=new-year-2027`).
- **Once-Per-User Window (Jan 1–3, 2027 IST):** Appears automatically from **Jan 1 through the first Sunday of Jan (Jan 3, 2027 IST)** and records one-time acknowledgment (`seen === true`) so returning students never see repeat popups.
- **Dismissal Protection**: Clicking outside the card does **not** dismiss the popup — instead, Fliky switches to an angry mood, shakes the card horizontally, plays a soft pop sound, and tells the student to tap **Continue** when ready.
- **Modal Queuing**: The Timetable announcement popup listens for `lambda-prep:new-year-popup-change` and waits until the New Year popup closes; on `/timetables`, the New Year popup is suppressed so subject selection stays focused.

## 5. Tactile UI Polish & Spotlight Layer

- **Status & Bookmark Toggles**: Circular gradient-filled status pills (`Will do`, `In progress`, `Done`) with pop animations and subtle synthesized pop/sweep sounds (`src/lib/ui-sounds.ts`).
- **Mouse-Trackable Spotlight (`src/components/lambda-prep/card-spotlight-layer.tsx`)**: Adds a subtle cursor-following shine across resource cards, quick search cards, timetable cards, and admin cards (automatically disabled on touch devices and `prefers-reduced-motion`).
- **25ms Card Hover Preview & Tooltip Delay**: Fast 25ms desktop preview popouts on resource cards and delayed tooltips that prevent flicker.
- **Interactive Onboarding Tour**: Walks students through real viewer controls (pen toolbar, grayscale, menu, scratchpad, PiP) with an enlarged animated Fliky speech cloud that reacts when the user clicks the wrong control or hesitates.
