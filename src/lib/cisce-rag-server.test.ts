import { describe, expect, it } from 'vitest';
import {
  extractPdfTextSafe,
  getCisceCatalogEntries,
  matchCiscePdfs,
  searchCommunityPdfLinks,
} from './cisce-rag-server';

describe('cisce-rag-server', () => {
  it('loads official CISCE PDF catalogue entries across ICSE 9-10 and ISC 11-12', () => {
    const all = getCisceCatalogEntries();
    expect(all.length).toBeGreaterThan(200);
    expect(all.every((e) => e.url.startsWith('/resources/cisce?'))).toBe(true);
  });

  it('matches official ICSE 10 Physics PYQ/SQP PDFs for board queries', () => {
    const matches = matchCiscePdfs('ICSE 10 Physics 2026 PYQ', 'icse-10', 'Physics', 2);
    expect(matches.length).toBeGreaterThan(0);
    expect(matches[0]?.classSlug).toBe('icse-10');
    expect(matches[0]?.subject.toLowerCase()).toContain('physics');
  });

  it('lazily matches Community PDFs as internal Lambda Prep links without Drive URLs', async () => {
    const matches = await searchCommunityPdfLinks({
      query: 'ICSE 10 Physics notes',
      activeClassSlug: 'icse-10',
      limit: 3,
    });
    expect(matches.length).toBeGreaterThan(0);
    expect(matches.every((m) => m.url.startsWith('/resources/community?'))).toBe(true);
    expect(matches.every((m) => !m.url.includes('drive.google.com'))).toBe(true);
  });

  it('extracts literal text from uncompressed PDF content streams safely', async () => {
    const fakePdf = [
      '%PDF-1.4',
      '1 0 obj << /Length 58 >>',
      'stream',
      'BT /F1 12 Tf 72 720 Td (Ohms Law V = I R ICSE Physics) Tj ET',
      'endstream',
      'endobj',
    ].join('\n');
    const bytes = new TextEncoder().encode(fakePdf);
    const text = await extractPdfTextSafe(bytes);
    expect(text).toContain('Ohms Law V = I R ICSE Physics');
  });
});
