import type { OnboardingStep } from '@/components/lambda-prep/onboarding-tour';

/**
 * Curated onboarding guide for the Resource Library (`/resources`).
 * Every step maps directly to real controls and capabilities present in the app.
 */
export const RESOURCES_TOUR_STEPS: readonly OnboardingStep[] = [
  {
    id: 'resources-welcome',
    eyebrow: 'Resource Library Guide',
    title: 'Find any ICSE or ISC paper in seconds',
    description:
      'Explore thousands of indexed notes, specimen papers, previous year questions, syllabi, and school prelims across Classes 9 to 12 — completely free with no login.',
    highlights: [
      { label: 'Two curated libraries', detail: 'Switch between Community uploads and Official CISCE publications.' },
      { label: 'Live preview & tools', detail: 'Read PDFs right in the browser with dark mode, bookmarks, ratings, and sharing.' },
    ],
    placement: 'center',
    tip: 'Use arrow keys to step through, or press Escape to close anytime.',
  },
  {
    id: 'resources-search',
    eyebrow: 'Global Search',
    title: 'Search every filename at once',
    description:
      'Type subjects, school names, exam years, or keywords to search across both Community and Official CISCE files simultaneously.',
    highlights: [
      { label: 'Smart abbreviations', detail: 'Try "phy", "sol", "sqp", exact "quotes", * wildcards, or -solution to exclude.' },
      { label: 'Recent searches', detail: 'Press Down arrow to recall your last 5 searches right inside the bar.' },
    ],
    target: '[data-tour="resources-search-input"]',
    placement: 'bottom',
    padding: 8,
    tip: 'Shortcut: press / or Ctrl/⌘ + K anywhere on the site to jump straight to search.',
  },
  {
    id: 'resources-filters',
    eyebrow: 'Filter & Sort',
    title: 'Narrow results with structured facets',
    description:
      'Open Filters to slice the library by Source, Class, Subject, Category, Year, and File type — or sort by best match, newest year, or file size.',
    highlights: [
      { label: 'Shareable URLs', detail: 'Every search term and filter updates the address bar so links can be shared directly.' },
      { label: 'Match modes', detail: 'Switch between Smart, Exact phrase, Starts with, and Regex patterns.' },
    ],
    target: '[data-tour="resources-filters-toggle"]',
    placement: 'bottom',
    padding: 8,
  },
  {
    id: 'resources-quick-searches',
    eyebrow: 'Quick Examples',
    title: 'One-tap queries to test the index',
    description:
      'Not sure what the filename index matches best? Tap any starter query to see live results immediately — including exclusion terms like -solution.',
    target: '[data-tour="resources-quick-searches"]',
    placement: 'bottom',
    padding: 8,
  },
  {
    id: 'resources-sources',
    eyebrow: 'Choose a Source',
    title: 'Browse Community or Official CISCE',
    description:
      'Prefer exploring folder by folder? Open either library card to pick your class, stream (ISC Science / Commerce / Humanities), and subject.',
    highlights: [
      { label: 'Community Resources', detail: 'Notes, prelim papers, and revision packs contributed by students and schools.' },
      { label: 'Official CISCE', detail: 'Syllabi, circulars, specimen papers, and publications sourced from cisce.org.' },
    ],
    target: '[data-tour="resources-sources"]',
    placement: 'top',
    padding: 10,
  },
  {
    id: 'resources-viewer-tools',
    eyebrow: 'Inside Every File',
    title: 'Tools built into the resource viewer',
    description:
      'Whenever you open a file inside a class or subject, the viewer gives you everything you need to study comfortably and stay organized.',
    highlights: [
      { label: 'Bookmark with labels', detail: 'Save files into custom study lists stored privately on your device.' },
      { label: 'Dark-reading mode', detail: 'Invert bright white PDF previews for comfortable late-night revision.' },
      { label: 'Share & QR code', detail: 'Copy a deep link straight to any file or scan a QR code on your phone.' },
      { label: 'Ratings, comments & reports', detail: 'Check peer ratings, discuss tricky papers, or flag broken links in one tap.' },
    ],
    placement: 'center',
    tip: 'Click the Guide button near the top of the page anytime to replay this tour.',
  },
];

/**
 * Curated onboarding guide for the Bookmarks page (`/bookmarks`).
 * Every step highlights real features implemented in `src/routes/bookmarks.tsx`.
 */
export const BOOKMARKS_TOUR_STEPS: readonly OnboardingStep[] = [
  {
    id: 'bookmarks-welcome',
    eyebrow: 'Bookmarks Guide',
    title: 'Your private, account-free study shelf',
    description:
      'Every resource you bookmark is saved right in this browser with an automatic IndexedDB backup mirror — no sign-up or cloud account needed.',
    highlights: [
      { label: 'Multi-label saving', detail: 'Add a single PDF or note to multiple labels like Midterms and Physics PYQs.' },
      { label: 'Portable anytime', detail: 'Share lists with classmates via a single link or download a JSON backup.' },
    ],
    placement: 'center',
    tip: 'Use arrow keys to step through, or press Escape to close anytime.',
  },
  {
    id: 'bookmarks-actions',
    eyebrow: 'Share & Backup',
    title: 'Share lists, export JSON, or import',
    description:
      'Use these three controls to move your saved resources across devices or share a curated pack with friends.',
    highlights: [
      { label: 'Share all / label', detail: 'Packs your bookmarks into the URL hash (#) so anyone can import with one click.' },
      { label: 'Backup JSON', detail: 'Saves a local .json file you can keep as a permanent offline snapshot.' },
      { label: 'Import', detail: 'Restore a backup file or paste a #study-list= / #bookmarks= share link.' },
    ],
    target: '[data-tour="bookmarks-actions"]',
    placement: 'bottom',
    padding: 8,
  },
  {
    id: 'bookmarks-labels',
    eyebrow: 'Organize',
    title: 'Group files with custom labels',
    description:
      'Switch between All bookmarks and individual labels here. Hover over any label to rename or delete it, or type a new name below to create one instantly.',
    target: '[data-tour="bookmarks-labels"]',
    placement: 'right',
    padding: 8,
  },
  {
    id: 'bookmarks-search',
    eyebrow: 'Quick Recall',
    title: 'Filter saved resources instantly',
    description:
      'Search inside the current view by filename, class label, or custom label name. On each saved card you can edit labels, open the resource, or remove it.',
    target: '[data-tour="bookmarks-search"]',
    placement: 'bottom',
    padding: 8,
  },
  {
    id: 'bookmarks-storage',
    eyebrow: 'Storage Health',
    title: 'Protect your bookmarks from cleanup',
    description:
      'Check live localStorage and IndexedDB mirror health here. Request persistent storage so your browser avoids clearing saved lists when low on disk space, or tap Refresh to re-sync.',
    target: '[data-tour="bookmarks-storage"]',
    placement: 'right',
    padding: 8,
    tip: 'Click the Guide button near the top of the page anytime to replay this tour.',
  },
];
