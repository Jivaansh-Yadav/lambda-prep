import { describe, expect, it } from 'vitest';
import {
  FLIKY_PDF_TTL_MS,
  buildFlikyPdfCacheKey,
  formatFlikyPdfExpiryLabel,
  hashPdfScript,
  isFlikyPdfExpired,
} from './fliky-generated-pdf-store';

describe('fliky-generated-pdf-store helpers', () => {
  it('computes stable hashes across whitespace and CRLF normalization', () => {
    const a = hashPdfScript('doc = PdfDoc("Optics")\ndoc.save("output.pdf")');
    const b = hashPdfScript('  doc = PdfDoc("Optics")\r\ndoc.save("output.pdf")  ');
    const c = hashPdfScript('doc = PdfDoc("Kinematics")\ndoc.save("output.pdf")');
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it('uses a 30-day TTL and formats expiry labels clearly', () => {
    const now = Date.now();
    expect(FLIKY_PDF_TTL_MS).toBe(30 * 24 * 60 * 60 * 1000);
    const active = { savedAt: now, expiresAt: now + FLIKY_PDF_TTL_MS };
    expect(isFlikyPdfExpired(active, now)).toBe(false);
    expect(formatFlikyPdfExpiryLabel(active, now)).toBe('Expires in 30d');

    const expired = { savedAt: now - FLIKY_PDF_TTL_MS - 1000, expiresAt: now - 1000 };
    expect(isFlikyPdfExpired(expired, now)).toBe(true);
    expect(formatFlikyPdfExpiryLabel(expired, now)).toBe('Expired');
  });

  it('builds safe cache keys per generated PDF id', () => {
    expect(buildFlikyPdfCacheKey('fliky-abc123')).toBe(
      'https://fliky-pdf.local/file?id=fliky-abc123',
    );
  });
});
