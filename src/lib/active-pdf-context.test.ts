import { beforeEach, describe, expect, it } from 'vitest';
import {
  buildActivePdfPath,
  buildAiPageContext,
  formatActivePageContextForPrompt,
  getActiveStudyPdf,
  parseInternalResourceLink,
  setActiveStudyPdf,
  subscribeActiveStudyPdf,
} from './active-pdf-context';

describe('active-pdf-context', () => {
  beforeEach(() => {
    setActiveStudyPdf(null);
  });

  it('tracks active study PDF and notifies subscribers', () => {
    let calls = 0;
    const unsub = subscribeActiveStudyPdf(() => {
      calls += 1;
    });

    const sample = {
      fileId: '1abcDEFghiJKLmno',
      name: 'Physics_2025_Specimen.pdf',
      source: 'cisce' as const,
      sourcePath: '/resources/cisce' as const,
      classSlug: 'icse-10',
      subject: 'Physics',
      md5Checksum: '0123456789abcdef0123456789abcdef',
      url: '/resources/cisce?class=icse-10&subject=Physics&md5=0123456789abcdef0123456789abcdef',
    };

    setActiveStudyPdf(sample);
    expect(getActiveStudyPdf()?.fileId).toBe(sample.fileId);
    expect(calls).toBe(1);

    // Duplicate update with identical identity should not re-emit.
    setActiveStudyPdf({ ...sample });
    expect(calls).toBe(1);

    setActiveStudyPdf(null);
    expect(getActiveStudyPdf()).toBeNull();
    expect(calls).toBe(2);
    unsub();
  });

  it('builds canonical relative deep-link paths with MD5 preferred over Drive ID', () => {
    const md5Path = buildActivePdfPath({
      sourcePath: '/resources/cisce',
      classSlug: 'icse-10',
      subject: 'Physics',
      item: { id: 'driveId123456', md5Checksum: 'ABCDEF0123456789ABCDEF0123456789' },
    });
    expect(md5Path).toBe(
      '/resources/cisce?class=icse-10&subject=Physics&md5=abcdef0123456789abcdef0123456789',
    );

    const fileFallback = buildActivePdfPath({
      sourcePath: '/resources/community',
      classSlug: 'isc-12',
      subject: 'Maths',
      item: { id: 'driveId123456', md5Checksum: null },
    });
    expect(fileFallback).toBe('/resources/community?class=isc-12&subject=Maths&file=driveId123456');
  });

  it('formats compact page and open PDF context for Fliky system prompt', () => {
    const ctx = buildAiPageContext('/resources/cisce', {
      fileId: '1abcDEFghiJKLmno',
      name: 'Chemistry_Prelim.pdf',
      source: 'community',
      sourcePath: '/resources/community',
      classSlug: 'icse-10',
      subject: 'Chemistry',
      url: '/resources/community?class=icse-10&subject=Chemistry&file=1abcDEFghiJKLmno',
    });

    const formatted = formatActivePageContextForPrompt(ctx);
    expect(formatted).toContain('Current page: `/resources/cisce`');
    expect(formatted).toContain('Open PDF: "Chemistry_Prelim.pdf"');
    expect(formatted).toContain('/resources/community?class=icse-10&subject=Chemistry&file=1abcDEFghiJKLmno');
    expect(formatActivePageContextForPrompt(null)).toBe('');
  });

  it('parses internal Lambda Prep links and identifies PDF deep links', () => {
    expect(
      parseInternalResourceLink(
        'https://lambda-prep.pages.dev/resources/cisce?class=icse-10&subject=Physics&md5=abcdef0123456789abcdef0123456789',
      ),
    ).toEqual({
      href: '/resources/cisce?class=icse-10&subject=Physics&md5=abcdef0123456789abcdef0123456789',
      isPdfDeepLink: true,
    });

    expect(parseInternalResourceLink('/timetables/icse-2027')).toEqual({
      href: '/timetables/icse-2027',
      isPdfDeepLink: false,
    });

    expect(parseInternalResourceLink('https://doxxmarks.pages.dev/?board=ICSE')).toBeNull();
  });
});
