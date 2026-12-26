import type { OnboardingStep } from '@/components/lambda-prep/onboarding-tour';

/**
 * Curated onboarding guide for the PDF Resource Watch view
 * (`src/components/lambda-prep/resource-watch.tsx`).
 * Every step highlights real controls present inside the viewer.
 */
export const WATCH_TOUR_STEPS: readonly OnboardingStep[] = [
  {
    id: 'watch-welcome',
    eyebrow: 'PDF Viewer Guide',
    title: 'Everything built into this viewer',
    description:
      'Read papers comfortably in place, switch between files in the same subject, save notes into custom labels, and share or report issues — all without leaving the page.',
    highlights: [
      { label: 'Persistent study tools', detail: 'Your reading time is tracked locally in Trending and your dark-reading toggle stays saved.' },
      { label: 'Zero account needed', detail: 'Bookmarks, ratings, comments, and reports work directly from this browser.' },
    ],
    placement: 'center',
    tip: 'Use arrow keys to move through steps, or press Escape to close anytime.',
  },
  {
    id: 'watch-toolbar',
    eyebrow: 'Viewer Toolbar',
    title: 'Five quick controls over the PDF',
    description:
      'Use the floating icon row in the top-right corner of the preview frame to read, download, save, or share this exact file. It fades out with the PDF controls and reappears when you hover or tap the preview.',
    highlights: [
      { label: 'Dark mode & Fullscreen', detail: 'Invert bright white PDFs for night reading, or expand the preview full screen.' },
      { label: 'Direct Download', detail: 'Save an offline PDF copy straight to your device without opening the Drive app.' },
      { label: 'Bookmark & Share', detail: 'Save to custom labels, or copy a share link and QR code.' },
    ],
    target: '[data-tour="watch-toolbar"]',
    placement: 'bottom',
    padding: 8,
  },
  {
    id: 'watch-actions',
    eyebrow: 'Report an Issue',
    title: 'Flag broken or misplaced files',
    description:
      'Tap Report an issue if a link is broken, duplicated, or uploaded to the wrong subject. Bookmarking lives in the top-right toolbar above the preview.',
    target: '[data-tour="watch-actions"]',
    placement: 'bottom',
    padding: 8,
  },
  {
    id: 'watch-meta',
    eyebrow: 'File Details',
    title: 'Check freshness, size, and activity',
    description:
      'See when this file was last updated, its exact download size, and live view/share counts before spending time on a large download.',
    target: '[data-tour="watch-meta"]',
    placement: 'bottom',
    padding: 8,
  },
  {
    id: 'watch-ratings',
    eyebrow: 'Community Ratings',
    title: 'Rate usefulness for other students',
    description:
      'Tap 1 to 5 stars to rate how helpful this paper or note was. Aggregate star ratings also appear as badges on cards in the library and sidebar.',
    target: '[data-tour="watch-ratings"]',
    placement: 'top',
    padding: 8,
  },
  {
    id: 'watch-comments',
    eyebrow: 'Discussion',
    title: 'Ask questions or leave study tips',
    description:
      'Post notes, errata, or chapter pointers tied directly to this file so classmates revising the same paper benefit immediately.',
    target: '[data-tour="watch-comments"]',
    placement: 'top',
    padding: 8,
  },
  {
    id: 'watch-sidebar',
    eyebrow: 'Subject Playlist',
    title: 'Jump between related files fast',
    description:
      'Switch to another paper, note, or solution in the same folder without going back. Long lists collapse cleanly — tap View all to expand them.',
    target: '[data-tour="watch-sidebar"]',
    placement: 'left',
    padding: 8,
    tip: 'Tap the Guide button below the file title anytime to replay this tour.',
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
