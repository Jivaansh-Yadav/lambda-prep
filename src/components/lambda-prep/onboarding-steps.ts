import type { OnboardingStep } from '@/components/lambda-prep/onboarding-tour';

/**
 * Interactive Fliky-guided walkthrough for the PDF viewer.
 * Skips basic navigation (zoom, next/prev page, fullscreen) and asks learners
 * to click each core tool — then explains the newly opened panel or modal!
 */
export const WATCH_TOUR_STEPS: readonly OnboardingStep[] = [
  {
    id: 'watch-welcome',
    eyebrow: 'Meet Fliky',
    title: 'Learn the study viewer by clicking',
    description:
      'I skipped the boring basics (zoom, pages, fullscreen). Follow my prompts to explore the Pen bar, Ask Fliky, Scratchpad, PiP mini player, Dark reading mode, and More tools menu!',
    mascotMood: 'happy',
    mascotLine: 'Hi! I’m Fliky — click what I point at, or I get grumpy!',
    placement: 'center',
    tip: 'You can press Skip or Esc anytime to exit.',
  },
  {
    id: 'watch-click-draw',
    eyebrow: 'Step 1 · Click',
    title: 'Open the Pen & Annotate bar',
    description:
      'Click the glowing Pen button right in the toolbar to unlock drawing, highlighting, text notes, and custom color wheel tools.',
    mascotMood: 'focus',
    mascotLine: 'Go on — tap the Pen button!',
    angryLine: 'Hey! Click the Pen button first — don’t skip ahead!',
    idleAngryLine: 'Still waiting… click the glowing Pen icon right up there!',
    doneLine: 'Woohoo! Pen bar unlocked!',
    target: '[data-tour="watch-btn-draw"]',
    clickTargetSelector: '[data-tour="watch-btn-draw"]',
    requireClick: true,
    placement: 'bottom',
    padding: 8,
  },
  {
    id: 'watch-ink-toolbar',
    eyebrow: 'Inside · Pen Toolbar',
    title: 'Draw right onto the PDF',
    description:
      'Pick Pen, Highlighter, Text, or Eraser — plus 3 quick colors and a built-in color wheel. Use two-finger drag or middle-click to pan while drawing.',
    mascotMood: 'excited',
    mascotLine: 'Everything saves automagically on this device!',
    highlights: [
      { label: 'Taper & sizes', detail: 'Smooth ink lines with adjustable pen and eraser thickness.' },
      { label: 'Sweep clear', detail: 'Tap the trash icon to clear cleanly with undo support.' },
    ],
    target: '[data-tour="watch-ink-toolbar"]',
    placement: 'bottom',
    padding: 8,
  },
  {
    id: 'watch-fliky-ai',
    eyebrow: 'Fliky AI · Doubt Solver',
    title: 'Ask Fliky about any question or diagram',
    description:
      'Click this button anytime to snip any diagram, tricky equation, or question on the page. Fliky Talkie opens with your snip attached to explain concepts step by step!',
    mascotMood: 'excited',
    mascotLine: 'Snip tricky questions or diagrams and ask me anytime!',
    highlights: [
      { label: 'Instant snip', detail: 'Drag a selection box over any question, formula, or figure.' },
      { label: 'Step-by-step help', detail: 'Get breakdown explanations, formulas, or marking scheme hints.' },
    ],
    target: '[data-tour="watch-btn-fliky-ai"]',
    clickTargetSelector: '[data-tour="watch-btn-fliky-ai"]',
    requireClick: false,
    placement: 'bottom',
    padding: 8,
    tip: 'Click Next to continue, or tap the button to test region snip.',
  },
  {
    id: 'watch-click-scratchpad',
    eyebrow: 'Step 2 · Click',
    title: 'Open the floating Scratchpad',
    description:
      'Click the glowing Scratchpad button to open an infinite rough-work canvas beside the paper.',
    mascotMood: 'peek',
    mascotLine: 'Tap the Scratchpad button for rough work!',
    angryLine: 'Uh-uh! Tap the glowing Scratchpad icon first!',
    idleAngryLine: 'Hello? The Scratchpad button is right there!',
    doneLine: 'Boom! Infinite canvas ready!',
    target: '[data-tour="watch-btn-scratchpad"]',
    clickTargetSelector: '[data-tour="watch-btn-scratchpad"]',
    requireClick: true,
    placement: 'bottom',
    padding: 8,
  },
  {
    id: 'watch-scratchpad-modal',
    eyebrow: 'Inside · Scratchpad',
    title: 'Infinite canvas beside your paper',
    description:
      'Switch Blank, Grid, or Ruled paper in one button. Drag the corner to expand the viewport without scaling your ink, pinch or Ctrl+scroll to zoom, and pan freely.',
    mascotMood: 'happy',
    mascotLine: 'Zero clutter — extra tools tuck cleanly into »!',
    target: '.lp-scratchpad',
    placement: 'left',
    padding: 8,
  },
  {
    id: 'watch-click-pip',
    eyebrow: 'Step 3 · Click',
    title: 'Launch the PiP Mini Player',
    description:
      'Click the glowing Mini Player (PiP) button to pop out a second view of this PDF for comparing questions with answers.',
    mascotMood: 'focus',
    mascotLine: 'Click the PiP button to float a mini copy!',
    angryLine: 'Not there! Click the glowing PiP button!',
    idleAngryLine: 'I’m tapping my foot… hit the PiP icon!',
    doneLine: 'Awesome! Side-by-side mode is open!',
    target: '[data-tour="watch-btn-pip"]',
    clickTargetSelector: '[data-tour="watch-btn-pip"]',
    requireClick: true,
    placement: 'bottom',
    padding: 8,
  },
  {
    id: 'watch-pip-modal',
    eyebrow: 'Inside · Mini Player',
    title: 'Compare two pages side by side',
    description:
      'Drag the PiP window by its header, resize from the corner, and jump to a formula sheet or marking scheme while scrolling the main paper.',
    mascotMood: 'excited',
    mascotLine: 'Perfect for checking Section B solutions!',
    target: '.lp-pip-panel',
    placement: 'left',
    padding: 8,
  },
  {
    id: 'watch-click-contrast',
    eyebrow: 'Step 4 · Click',
    title: 'Try Dark / Grayscale reading mode',
    description:
      'Click the glowing contrast icon to flip bright white pages into eye-friendly dark reading mode.',
    mascotMood: 'peek',
    mascotLine: 'Tap the contrast button — your eyes will thank you!',
    angryLine: 'Wrong button! Tap the glowing dark-mode icon!',
    idleAngryLine: 'Late-night eyes need dark mode — click it!',
    doneLine: 'Smooth! Night-study mode toggled!',
    target: '[data-tour="watch-btn-contrast"]',
    clickTargetSelector: '[data-tour="watch-btn-contrast"]',
    requireClick: true,
    placement: 'bottom',
    padding: 8,
  },
  {
    id: 'watch-click-more',
    eyebrow: 'Step 5 · Click',
    title: 'Open the More tools (») menu',
    description:
      'Click the glowing » button to reveal page layout, rotation, Hand pan tool, two-page book spreads, and file info.',
    mascotMood: 'focus',
    mascotLine: 'One last click — open the » menu!',
    angryLine: 'Close, but click the glowing » button!',
    idleAngryLine: 'Tap the » icon to peek at the secret drawer!',
    doneLine: 'Nailed it! Look at all those extra tools!',
    target: '[data-tour="watch-btn-more"]',
    clickTargetSelector: '[data-tour="watch-btn-more"] [data-testid="pdf-secondary-tools-btn"]',
    requireClick: true,
    placement: 'bottom',
    padding: 8,
  },
  {
    id: 'watch-more-menu',
    eyebrow: 'Inside · More Tools',
    title: 'Rotation, spreads & pan mode',
    description:
      'Switch vertical or horizontal scrolling, flip to a book spread, rotate sideways scans, or switch to the Hand tool to scroll effortlessly.',
    mascotMood: 'happy',
    mascotLine: 'Power-user controls all tucked neatly inside!',
    target: '[data-testid="pdf-secondary-tools-menu"]',
    placement: 'left',
    padding: 8,
  },
  {
    id: 'watch-primary-actions',
    eyebrow: 'All Set!',
    title: 'Save offline, bookmark & share',
    description:
      'Save any PDF offline for a full month, sort papers into Bookmark labels, or share a direct link with classmates. You’re ready to crush revision!',
    mascotMood: 'excited',
    mascotLine: 'You passed Fliky’s tour! Happy studying!',
    target: '[data-tour="watch-primary-actions"]',
    placement: 'bottom',
    padding: 8,
    tip: 'Tap Guide below the comments anytime to replay this tour.',
  },
];

/**
 * Concise onboarding guide for the Bookmarks page (`/bookmarks`).
 */
export const BOOKMARKS_TOUR_STEPS: readonly OnboardingStep[] = [
  {
    id: 'bookmarks-welcome',
    eyebrow: 'Bookmarks',
    title: 'Your private study shelf',
    description:
      'Saved papers stay in this browser with no account required. Group them with labels, back them up, or send a list to friends.',
    mascotMood: 'happy',
    mascotLine: 'Tap me anytime for a quick study tip.',
    placement: 'center',
    tip: 'Arrow keys move between steps. Press Esc to close.',
  },
  {
    id: 'bookmarks-actions',
    eyebrow: 'Backup & Share',
    title: 'Share lists or save a backup',
    description:
      'Create a shareable link for a label, export a JSON backup file, or import a list sent by a classmate.',
    mascotMood: 'focus',
    mascotLine: 'One link carries your whole revision list.',
    target: '[data-tour="bookmarks-actions"]',
    placement: 'bottom',
    padding: 8,
  },
  {
    id: 'bookmarks-labels',
    eyebrow: 'Labels',
    title: 'Organize by exam or topic',
    description:
      'Filter saved files by label, rename or delete existing labels on hover, and add new ones below.',
    mascotMood: 'peek',
    mascotLine: 'One paper can belong to several labels.',
    target: '[data-tour="bookmarks-labels"]',
    placement: 'right',
    padding: 8,
  },
  {
    id: 'bookmarks-search',
    eyebrow: 'Search',
    title: 'Find saved papers fast',
    description:
      'Filter by filename, class, or label, then open, re-tag, or remove cards right in place.',
    mascotMood: 'focus',
    mascotLine: 'Instant recall during exam week.',
    target: '[data-tour="bookmarks-search"]',
    placement: 'bottom',
    padding: 8,
  },
  {
    id: 'bookmarks-storage',
    eyebrow: 'Storage',
    title: 'Keep your shelf safe',
    description:
      'Check local storage health and ask your browser to keep saved bookmarks protected when space gets low.',
    mascotMood: 'happy',
    mascotLine: 'All set — good luck revising!',
    target: '[data-tour="bookmarks-storage"]',
    placement: 'right',
    padding: 8,
    tip: 'Click Guide near the top to replay this anytime.',
  },
];
