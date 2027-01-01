/**
 * Pure display & layout helpers for resource cards, hover popouts,
 * viewport-clamped popovers, and arrow-pointing hover tooltips.
 */

export interface BoxRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface ViewportSize {
  width: number;
  height: number;
}

/**
 * Strips a redundant leading subject name prefix (e.g. "Chemistry - ",
 * "Chemistry – ", "Chemistry — ", "Chemistry: ") from displayed filenames
 * when already viewing that specific subject.
 */
export function stripSubjectPrefix(name: string, subject?: string | null): string {
  const rawName = name.trim();
  const rawSubject = subject?.trim();
  if (!rawName || !rawSubject) return name;

  const escaped = rawSubject.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Match optional leading board prefix? No — keep it strict to the exact subject name
  // followed by a dash/en-dash/em-dash/colon separator so we never mangle unrelated titles.
  const regex = new RegExp(`^${escaped}\\s*(?:[-–—:]\\s*)+`, 'i');
  const stripped = rawName.replace(regex, '').trim();
  return stripped.length > 0 ? stripped : name;
}

/**
 * Strips a trailing file extension (e.g. ".pdf", ".docx", ".zip") from displayed filenames
 * when the extension/badge is already displayed separately.
 */
export function stripFileExtension(name: string): string {
  const raw = name.trim();
  if (!raw) return name;
  return raw.replace(/\.[a-zA-Z0-9]+$/, '').trim();
}

/**
 * Formats a resource's display name by removing both the redundant subject prefix
 * and the trailing file extension suffix.
 */
export function formatResourceDisplayName(name: string, subject?: string | null): string {
  const withoutPrefix = stripSubjectPrefix(name, subject);
  return stripFileExtension(withoutPrefix);
}

/**
 * Computes a popout rect that expands around the hovered card just enough to
 * touch the surrounding resource cards' borders (based on the measured grid gap).
 * Stays clamped safely inside the viewport.
 */
export function computeTouchingPopoutRect(
  cardRect: BoxRect,
  viewport: ViewportSize,
  gapX: number,
  gapY: number,
  minHeight: number,
  margin = 10,
): {
  left: number;
  top: number;
  width: number;
  height: number;
  originX: number;
  originY: number;
} {
  const padX = Math.max(8, Math.min(28, Math.round(gapX)));
  const padY = Math.max(8, Math.min(26, Math.round(gapY)));

  // Expand by full gap on each side (minus 1px border kiss) so outer edges touch neighbors' borders.
  const width = Math.round(cardRect.width + padX * 2 - 2);
  const desiredHeight = Math.max(minHeight, Math.round(cardRect.height + padY * 2 - 2));
  const height = desiredHeight;

  const centerX = cardRect.left + cardRect.width / 2;
  const centerY = cardRect.top + cardRect.height / 2;

  // Never shift the popout away from its card center to fit the viewport — let part
  // of it clip at the screen edge rather than sliding over neighboring resource cards.
  void viewport;
  void margin;
  const left = centerX - width / 2;
  const top = centerY - height / 2;

  return {
    left: Math.round(left),
    top: Math.round(top),
    width,
    height,
    originX: Math.round(width / 2),
    originY: Math.round(height / 2),
  };
}

/**
 * Computes smart rounded cloud tooltip placement so the bubble never overflows
 * the viewport and its triangular arrow always points straight at the target center.
 */
export function computeSmartTooltipPosition(
  anchor: BoxRect,
  tipSize: { width: number; height: number },
  viewport: ViewportSize,
  options?: { gap?: number; margin?: number; arrowPadding?: number },
): {
  left: number;
  top: number;
  placement: 'top' | 'bottom';
  arrowLeft: number;
} {
  const gap = options?.gap ?? 9;
  const margin = options?.margin ?? 8;
  const arrowPadding = options?.arrowPadding ?? 14;

  const centerX = anchor.left + anchor.width / 2;
  const spaceAbove = anchor.top - margin;
  const spaceBelow = viewport.height - (anchor.top + anchor.height) - margin;

  // Prefer above the button unless there isn't room and below has more space.
  const needed = tipSize.height + gap;
  const placement: 'top' | 'bottom' =
    spaceAbove >= needed || spaceAbove >= spaceBelow ? 'top' : 'bottom';

  const idealTop =
    placement === 'top'
      ? anchor.top - tipSize.height - gap
      : anchor.top + anchor.height + gap;

  const top = Math.max(
    margin,
    Math.min(idealTop, Math.max(margin, viewport.height - tipSize.height - margin)),
  );

  const idealLeft = centerX - tipSize.width / 2;
  const left = Math.max(
    margin,
    Math.min(idealLeft, Math.max(margin, viewport.width - tipSize.width - margin)),
  );

  const maxArrow = Math.max(arrowPadding, tipSize.width - arrowPadding);
  const arrowLeft = Math.max(arrowPadding, Math.min(maxArrow, centerX - left));

  return {
    left: Math.round(left),
    top: Math.round(top),
    placement,
    arrowLeft: Math.round(arrowLeft),
  };
}

/**
 * Shifts a fixed/absolute popover by (dx, dy) so it remains inside viewport bounds.
 */
export function clampOffsetToViewport(
  rect: BoxRect,
  viewport: ViewportSize,
  margin = 10,
): { dx: number; dy: number } {
  let dx = 0;
  let dy = 0;
  if (rect.left < margin) {
    dx = margin - rect.left;
  } else if (rect.left + rect.width > viewport.width - margin) {
    dx = viewport.width - margin - (rect.left + rect.width);
  }
  if (rect.top < margin) {
    dy = margin - rect.top;
  } else if (rect.top + rect.height > viewport.height - margin) {
    dy = viewport.height - margin - (rect.top + rect.height);
  }
  return { dx: Math.round(dx), dy: Math.round(dy) };
}

const ROOT_EDITOR_PICK_FOLDER_NAMES = new Set([
  'prelim papers',
  'prelims',
  'sample papers',
  'sample paper',
  'sample & specimen papers',
]);

/**
 * True for Drive folders placed directly at the root of a subject that are
 * curated as Editor's Choice collections (e.g. "Prelim Papers", "Sample Papers").
 * Deliberately excludes Miscellaneous collections prefixed with "PYQ Prelims ·".
 */
export function isRootEditorPickFolderName(name: string): boolean {
  const normalized = name.trim().replace(/\s+/g, ' ').toLowerCase();
  return ROOT_EDITOR_PICK_FOLDER_NAMES.has(normalized);
}

/**
 * Moves matching subject-root groups (Prelim Papers, Sample Papers, etc.) into
 * Editor's Choice folder cards while preserving all existing editorFolders and
 * loose Editor's Choice files.
 */
export function promoteSubjectRootFoldersToEditorChoice<
  TItem,
  TFolder extends { type: 'folder'; name: string; children: Array<TFolder | TItem> },
>(
  groups: Array<{ group: string; items: TItem[] }>,
  existingEditorFolders: TFolder[] | undefined,
  editorFoldersGroup = 'General',
): {
  displayGroups: Array<{ group: string; items: TItem[] }>;
  editorFolders: TFolder[] | undefined;
} {
  const promoted: TFolder[] = [];
  const remaining: Array<{ group: string; items: TItem[] }> = [];

  for (const g of groups) {
    if (isRootEditorPickFolderName(g.group) && g.items.length > 0) {
      promoted.push({
        type: 'folder',
        name: g.group,
        children: g.items,
      } as TFolder);
    } else {
      remaining.push(g);
    }
  }

  const baseFolders = existingEditorFolders ?? [];
  if (promoted.length === 0 && baseFolders.length === 0) {
    return { displayGroups: groups, editorFolders: existingEditorFolders };
  }

  // Deduplicate by lowercased folder name so a future re-crawl never doubles a folder card.
  const seen = new Set(baseFolders.map((f) => f.name.trim().toLowerCase()));
  const mergedFolders = [
    ...baseFolders,
    ...promoted.filter((f) => !seen.has(f.name.trim().toLowerCase())),
  ];

  const hasEditorGroup = remaining.some(
    (g) => g.group.toLowerCase() === editorFoldersGroup.toLowerCase(),
  );
  const displayGroups = hasEditorGroup
    ? remaining
    : [{ group: editorFoldersGroup, items: [] }, ...remaining];

  return { displayGroups, editorFolders: mergedFolders };
}

