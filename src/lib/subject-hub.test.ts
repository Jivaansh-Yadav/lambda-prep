import { describe, expect, it } from 'vitest';
import {
  describeSubjectHub,
  FOLDER_PREVIEW_LIMIT,
  getFolderPreviewState,
  groupHubResources,
  listSubjectHubPaths,
  loadSubjectHub,
  slugify,
  subjectHubJsonLd,
} from '@/lib/subject-hub';

describe('subject-hub', () => {
  it('getFolderPreviewState caps folders above 20 files until expanded', () => {
    expect(FOLDER_PREVIEW_LIMIT).toBe(20);
    expect(getFolderPreviewState(1, false)).toEqual({ hasOverflow: false, visibleCount: 1 });
    expect(getFolderPreviewState(20, false)).toEqual({ hasOverflow: false, visibleCount: 20 });
    expect(getFolderPreviewState(21, false)).toEqual({ hasOverflow: true, visibleCount: 20 });
    expect(getFolderPreviewState(271, false)).toEqual({ hasOverflow: true, visibleCount: 20 });
    expect(getFolderPreviewState(271, true)).toEqual({ hasOverflow: true, visibleCount: 271 });
  });

  it('slugify matches the data layer naming rule for real subjects', () => {
    expect(slugify('History & Civics')).toBe('history-civics');
    expect(slugify('Literature in English')).toBe('literature-in-english');
    expect(slugify('Commercial Applications')).toBe('commercial-applications');
    expect(slugify('  Physics  ')).toBe('physics');
  });

  it('describeSubjectHub builds distinct, factual 140-160 char descriptions', () => {
    const physics = describeSubjectHub({
      board: 'ICSE',
      grade: '10',
      subject: 'Physics',
      counts: { cisce: 38, community: 412 },
      years: ['2024', '2026'],
      kinds: ['prelims papers', 'specimen papers', 'syllabus documents'],
    });
    const chemistry = describeSubjectHub({
      board: 'ICSE',
      grade: '10',
      subject: 'Chemistry',
      counts: { cisce: 35, community: 480 },
      years: ['2025'],
      kinds: ['prelims papers', 'revision notes'],
    });

    expect(physics).not.toBe(chemistry);
    expect(physics).toContain('ICSE Class 10 Physics');
    expect(physics).toContain('412');
    expect(physics).toContain('38');
    expect(physics).toContain('2026');
    expect(physics.length).toBeGreaterThanOrEqual(140);
    expect(physics.length).toBeLessThanOrEqual(160);
    expect(physics.endsWith('.')).toBe(true);
    expect(physics).not.toMatch(/!|\b(?:discover|explore|unlock)\b/i);

    expect(chemistry).toContain('ICSE Class 10 Chemistry');
    expect(chemistry.toLowerCase()).not.toContain('specimen');
    expect(chemistry.length).toBeGreaterThanOrEqual(140);
    expect(chemistry.length).toBeLessThanOrEqual(160);
  });

  it('loadSubjectHub loads icse-10 physics with deduped Drive links and stripped extensions', async () => {
    const hub = await loadSubjectHub('icse-10', 'physics');
    expect(hub).toBeDefined();
    if (!hub) return;

    expect(hub.classSlug).toBe('icse-10');
    expect(hub.subjectSlug).toBe('physics');
    expect(hub.subject).toBe('Physics');
    expect(hub.board).toBe('ICSE');
    expect(hub.grade).toBe('10');
    expect(hub.total).toBeGreaterThan(100);
    expect(hub.indexable).toBe(true);
    expect(hub.counts.cisce + hub.counts.community).toBe(hub.total);
    expect(hub.counts.cisce).toBeGreaterThan(0);
    expect(hub.counts.community).toBeGreaterThan(0);

    const uniqueIds = new Set(hub.resources.map(r => r.id));
    expect(uniqueIds.size).toBe(hub.resources.length);

    // CISCE resources come before community resources.
    const firstCommunityIdx = hub.resources.findIndex(r => r.source === 'community');
    const lastCisceIdx = hub.resources.map(r => r.source).lastIndexOf('cisce');
    expect(lastCisceIdx).toBeLessThan(firstCommunityIdx);

    for (const resource of hub.resources) {
      expect(
        resource.url.startsWith('https://lambda-prep.pages.dev/resources/cisce?') ||
          resource.url.startsWith('https://lambda-prep.pages.dev/resources/community?'),
      ).toBe(true);
      expect(resource.url).not.toContain('drive.google.com');
      expect(resource.path.startsWith('/resources/')).toBe(true);
      expect(resource.url.endsWith(resource.path)).toBe(true);
      expect(resource.title.toLowerCase().endsWith('.pdf')).toBe(false);
    }

    const ld = subjectHubJsonLd(hub);
    const graph = ld['@graph'] as Array<Record<string, unknown>>;
    expect(Array.isArray(graph)).toBe(true);
    expect(graph.some(node => node['@type'] === 'CollectionPage')).toBe(true);
    expect(graph.some(node => node['@type'] === 'BreadcrumbList')).toBe(true);
    const collection = graph.find(node => node['@type'] === 'CollectionPage');
    const mainEntity = collection?.['mainEntity'] as { numberOfItems: number; itemListElement: unknown[] };
    expect(mainEntity.numberOfItems).toBe(hub.total);
    expect(mainEntity.itemListElement.length).toBe(100);
  });

  it('groupHubResources preserves order, separates CISCE vs community sections, and keeps every file', async () => {
    const hub = await loadSubjectHub('icse-10', 'physics');
    expect(hub).toBeDefined();
    if (!hub) return;

    const sections = groupHubResources(hub.resources);
    expect(sections.length).toBeGreaterThan(1);
    const uniqueKeys = new Set(sections.map(s => s.key));
    expect(uniqueKeys.size).toBe(sections.length);
    const totalGrouped = sections.reduce((sum, s) => sum + s.items.length, 0);
    expect(totalGrouped).toBe(hub.total);
    expect(sections[0]?.source).toBe('cisce');
    expect(sections.some(s => s.source === 'community')).toBe(true);
  });

  it('loadSubjectHub returns undefined for missing subjects or classes', async () => {
    expect(await loadSubjectHub('icse-10', 'does-not-exist')).toBeUndefined();
    expect(await loadSubjectHub('unknown-class', 'physics')).toBeUndefined();
  });

  it('listSubjectHubPaths returns indexable hubs with clean paths and YYYY-MM-DD lastmod', async () => {
    const paths = await listSubjectHubPaths();
    expect(paths.length).toBeGreaterThan(20);
    expect(paths.some(entry => entry.path === '/classes/icse-10/physics')).toBe(true);

    for (const entry of paths) {
      expect(entry.path.includes('?')).toBe(false);
      expect(entry.path.startsWith('/classes/')).toBe(true);
      expect(entry.lastmod).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });
});
