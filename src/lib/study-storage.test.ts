import { beforeEach, describe, expect, it } from 'vitest';
import {
  createStudyList,
  exportAllBookmarksShareUrl,
  exportBookmarksJson,
  exportStudyListShareUrl,
  getUniqueBookmarkedItems,
  importBookmarksJson,
  importSharedStudyList,
  loadStudyLists,
  parseStudyListShareInput,
  toggleItemInList,
} from './study-storage';

describe('study-storage', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('persists bookmarks across multiple labels and writes both v2 and v1 keys', () => {
    const pre = loadStudyLists()[0]!;
    const rev = loadStudyLists()[1]!;

    const item = {
      fileId: 'file-1',
      fileName: 'ICSE Physics Specimen.pdf',
      classLabel: 'Class 10',
      href: '/classes/icse-10/physics?file=file-1',
    };

    expect(toggleItemInList(pre.id, item)).toBe(true);
    expect(toggleItemInList(rev.id, item)).toBe(true);

    expect(window.localStorage.getItem('lp_study_lists_v2')).toBeTruthy();
    expect(window.localStorage.getItem('lp_study_lists_v1')).toBeTruthy();

    const unique = getUniqueBookmarkedItems();
    expect(unique).toHaveLength(1);
    expect(unique[0]?.labelIds).toEqual([pre.id, rev.id]);

    // Removing from one label keeps it in the other
    expect(toggleItemInList(pre.id, item)).toBe(false);
    expect(getUniqueBookmarkedItems()[0]?.labelIds).toEqual([rev.id]);
  });

  it('round-trips both single-label and all-bookmarks share URLs', () => {
    const custom = createStudyList('Formulas')!;
    toggleItemInList(custom.id, {
      fileId: 'f-math',
      fileName: 'Formula Sheet.pdf',
      classLabel: 'Class 12',
      href: '/classes/isc-12/math?file=f-math',
    });

    const singleUrl = exportStudyListShareUrl(loadStudyLists().find((l) => l.id === custom.id)!);
    expect(singleUrl).toContain('/bookmarks#study-list=');
    const parsedSingle = parseStudyListShareInput(singleUrl);
    expect(parsedSingle).toHaveLength(1);
    expect(parsedSingle?.[0]?.name).toBe('Formulas');
    expect(parsedSingle?.[0]?.items).toHaveLength(1);

    const allUrl = exportAllBookmarksShareUrl(loadStudyLists());
    expect(allUrl).toContain('/bookmarks#bookmarks=');

    window.localStorage.clear();
    const summary = importSharedStudyList(allUrl);
    expect(summary?.importedLabels).toBe(1);
    expect(summary?.importedItems).toBe(1);
    expect(getUniqueBookmarkedItems()).toHaveLength(1);
  });

  it('exports and restores JSON backup without duplicating existing bookmarks', () => {
    const label = createStudyList('Boards')!;
    toggleItemInList(label.id, {
      fileId: 'f-bio',
      fileName: 'Bio Notes.pdf',
      classLabel: 'Class 10',
      href: '/classes/icse-10/biology?file=f-bio',
    });

    const json = exportBookmarksJson();
    // Importing onto existing store should add 0 duplicates
    const dupSummary = importBookmarksJson(json);
    expect(dupSummary?.importedItems).toBe(0);

    // Clearing and restoring should recover the label and bookmark
    window.localStorage.clear();
    const restoreSummary = importBookmarksJson(json);
    expect(restoreSummary?.importedItems).toBe(1);
    expect(loadStudyLists().some((l) => l.name === 'Boards')).toBe(true);
  });
});
