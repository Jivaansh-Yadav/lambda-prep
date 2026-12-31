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

## 3. Fliky Study Companion (`src/components/lambda-prep/fliky-island.tsx`) & Flicky-Talkie (`/flicky-talkie`)

- Floating mascot button opening a unified **3-tab panel** (`Exam`, `Focus`, `New`) plus **Flicky-Talkie** mode:
  - **Exam**: Next paper countdown using exact CISCE IST timestamps, flip tiles, weekly next-paper digest, quick timetable link, and daily study goal bar.
  - **Focus**: Pomodoro flip timer (`25/5`, `50/10`, `15/3`), sound toggle, auto-pause on tab hide/scroll, and reset control.
  - **New**: Scrollable feed of recently crawled catalogue files **plus personal student status notifications** (`src/lib/student-notifications-server.ts`) — showing accepted/rejected contribution decisions + review notes, team replies to footer messages, and issue report status updates mapped via the student's `user_id`.
- **Consistent Panel Height**: All three `.lp-island-section` tabs lock to an identical height so the tab bar and outer popover never jump when switching tabs.
- **Flicky-Talkie (`/flicky-talkie` & Fliky Dock — `src/components/lambda-prep/ai-chat-panel.tsx`)**:
  - **Responsive Gemini-Style Sidebar Drawer**: Shows sidebar by default on desktop (`>= 860px`) with toggle; starts hidden on mobile (`< 860px`) behind a persistent toggle button (`History (N)`) and dismisses on outside tap, swipe, or `Escape`.
  - **Zero-Cooldown Instant Answers & Panic Error Styling**: Sends prompts immediately without client/server throttling, renders HTTP failure numbers verbatim inside crimson panic cards (`429 429`, `502 502`, `503 503`), and logs prompts + text-only attachment signallers per student `user_id` into `flicky_student_prompts`.
  - **Doodles & Suppression**: Supports the floating handwritten study doodles toggle across student pages (including `/flicky-talkie` closing card), keeps only the compact doodle pen pill in the header on narrow mobile screens (`<= 640px`), and suppresses the angry Flicky GRR mood when toggling doodles inside `/admin` or on small-screen mobile headers.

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
