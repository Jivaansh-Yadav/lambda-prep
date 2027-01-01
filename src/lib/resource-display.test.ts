import { describe, expect, it } from 'vitest';
import {
  clampOffsetToViewport,
  computeSmartTooltipPosition,
  computeTouchingPopoutRect,
  formatResourceDisplayName,
  isRootEditorPickFolderName,
  promoteSubjectRootFoldersToEditorChoice,
  stripFileExtension,
  stripSubjectPrefix,
} from './resource-display';

describe('stripSubjectPrefix & stripFileExtension', () => {
  it('strips leading subject prefix with dash, en-dash, em-dash, or colon', () => {
    expect(stripSubjectPrefix('Chemistry - Notes.pdf', 'Chemistry')).toBe('Notes.pdf');
    expect(stripSubjectPrefix('Chemistry – MCQs 2025.pdf', 'Chemistry')).toBe('MCQs 2025.pdf');
    expect(stripSubjectPrefix('Chemistry — Arihant.pdf', 'Chemistry')).toBe('Arihant.pdf');
    expect(stripSubjectPrefix('chemistry: Organic Reactions.pdf', 'Chemistry')).toBe('Organic Reactions.pdf');
  });

  it('leaves non-matching subjects and empty inputs unchanged', () => {
    expect(stripSubjectPrefix('Physics - Optics.pdf', 'Chemistry')).toBe('Physics - Optics.pdf');
    expect(stripSubjectPrefix('Organic Chemistry Notes.pdf', 'Chemistry')).toBe('Organic Chemistry Notes.pdf');
    expect(stripSubjectPrefix('Chemistry - Notes.pdf', '')).toBe('Chemistry - Notes.pdf');
    expect(stripSubjectPrefix('Chemistry - ', 'Chemistry')).toBe('Chemistry - ');
  });

  it('strips trailing file extensions cleanly', () => {
    expect(stripFileExtension('Notes.pdf')).toBe('Notes');
    expect(stripFileExtension('Chapter 1 - Light.docx')).toBe('Chapter 1 - Light');
    expect(stripFileExtension('Sample_Paper.ZIP')).toBe('Sample_Paper');
    expect(stripFileExtension('NoExtension')).toBe('NoExtension');
  });

  it('formats resource display name by removing both subject prefix and file extension', () => {
    expect(formatResourceDisplayName('Chemistry - Notes.pdf', 'Chemistry')).toBe('Notes');
    expect(formatResourceDisplayName('Physics – Sample Paper - 01.PDF', 'Physics')).toBe('Sample Paper - 01');
  });
});

describe('computeTouchingPopoutRect', () => {
  it('expands just enough to kiss surrounding card borders using grid gap', () => {
    const pos = computeTouchingPopoutRect(
      { left: 200, top: 200, width: 180, height: 150 },
      { width: 1280, height: 800 },
      14,
      14,
      150,
    );
    expect(pos.width).toBe(206); // 180 + 14*2 - 2
    expect(pos.height).toBe(176); // 150 + 14*2 - 2
    expect(pos.left).toBe(187);
    expect(pos.top).toBe(187);
  });

  it('stays centered over edge cards without shifting onto neighboring cards', () => {
    const pos = computeTouchingPopoutRect(
      { left: 4, top: 6, width: 200, height: 160 },
      { width: 400, height: 400 },
      16,
      16,
      180,
      10,
    );
    expect(pos.width).toBe(230); // 200 + 16*2 - 2
    expect(pos.height).toBe(190); // 160 + 16*2 - 2
    expect(pos.left).toBe(-11); // 104 - 115 (centered on card, clips at viewport edge)
    expect(pos.top).toBe(-9); // 86 - 95
    expect(pos.originX).toBe(115);
    expect(pos.originY).toBe(95);
  });
});

describe('computeSmartTooltipPosition', () => {
  it('places tooltip above button with centered arrow when space permits', () => {
    const res = computeSmartTooltipPosition(
      { left: 500, top: 200, width: 40, height: 32 },
      { width: 120, height: 30 },
      { width: 1280, height: 800 },
    );
    expect(res.placement).toBe('top');
    expect(res.arrowLeft).toBe(60);
    expect(res.left).toBe(460);
    expect(res.top).toBe(161);
  });

  it('flips below and shifts arrow toward edge button near top-right corner', () => {
    const res = computeSmartTooltipPosition(
      { left: 1240, top: 10, width: 32, height: 32 },
      { width: 140, height: 30 },
      { width: 1280, height: 800 },
    );
    expect(res.placement).toBe('bottom');
    expect(res.left).toBe(1132);
    expect(res.arrowLeft).toBe(124); // 1256 - 1132 -> points straight at button center
  });
});

describe('clampOffsetToViewport', () => {
  it('returns zero shift when inside viewport and pulls inward when overflowing', () => {
    expect(
      clampOffsetToViewport({ left: 100, top: 100, width: 200, height: 150 }, { width: 800, height: 600 }),
    ).toEqual({ dx: 0, dy: 0 });
    expect(
      clampOffsetToViewport({ left: 650, top: 500, width: 200, height: 150 }, { width: 800, height: 600 }, 10),
    ).toEqual({ dx: -60, dy: -60 });
    expect(
      clampOffsetToViewport({ left: -20, top: -5, width: 200, height: 150 }, { width: 800, height: 600 }, 10),
    ).toEqual({ dx: 30, dy: 15 });
  });
});

describe('promoteSubjectRootFoldersToEditorChoice', () => {
  it('matches root Prelim Papers and Sample Papers folders but ignores Miscellaneous PYQ Prelims groups', () => {
    expect(isRootEditorPickFolderName('Prelim Papers')).toBe(true);
    expect(isRootEditorPickFolderName('Sample Papers')).toBe(true);
    expect(isRootEditorPickFolderName('Sample & Specimen Papers')).toBe(true);
    expect(isRootEditorPickFolderName('  prelims  ')).toBe(true);
    expect(isRootEditorPickFolderName('PYQ Prelims · 2025 Prelim Papers')).toBe(false);
    expect(isRootEditorPickFolderName('Notes')).toBe(false);
  });

  it('folds matching groups into Editor’s Choice folders while keeping loose General items and existing folders', () => {
    const groups = [
      { group: 'General', items: [{ id: 'g1' }] },
      { group: 'Prelim Papers', items: [{ id: 'p1' }, { id: 'p2' }] },
      { group: 'Sample Papers', items: [{ id: 's1' }] },
      { group: 'PYQ Prelims · 2025 Prelim Papers', items: [{ id: 'm1' }] },
    ];
    const existing = [
      { type: 'folder' as const, name: 'Julius Caesar', children: [{ id: 'j1' }] },
    ];
    const res = promoteSubjectRootFoldersToEditorChoice(groups, existing, 'General');
    expect(res.displayGroups.map((g) => g.group)).toEqual(['General', 'PYQ Prelims · 2025 Prelim Papers']);
    expect(res.displayGroups[0]?.items).toEqual([{ id: 'g1' }]);
    expect(res.editorFolders?.map((f) => f.name)).toEqual([
      'Julius Caesar',
      'Prelim Papers',
      'Sample Papers',
    ]);
  });

  it('deduplicates already-crawled editor folders by name', () => {
    const groups = [
      { group: 'Prelim Papers', items: [{ id: 'p1' }] },
      { group: 'Notes', items: [{ id: 'n1' }] },
    ];
    const existing = [
      { type: 'folder' as const, name: 'prelim papers', children: [{ id: 'p1' }] },
    ];
    const res = promoteSubjectRootFoldersToEditorChoice(groups, existing, 'General');
    expect(res.editorFolders).toHaveLength(1);
    expect(res.displayGroups.map((g) => g.group)).toEqual(['General', 'Notes']);
  });
});

