import { describe, expect, it } from 'vitest';
import { chunkSizeFor } from './contribute-upload-client';
import { MAX_UPLOAD_BYTES, MAX_UPLOAD_LABEL } from './upload-policy';

const MiB = 1024 * 1024;
/** Drive's resumable protocol: every chunk but the last must be a multiple
 * of 256 KiB. */
const DRIVE_ALIGNMENT = 256 * 1024;

describe('contribution upload limits', () => {
  it('allows 200 MB and nothing larger', () => {
    expect(MAX_UPLOAD_BYTES).toBe(200 * MiB);
    expect(MAX_UPLOAD_LABEL).toBe('200 MB');
  });
});

describe('chunkSizeFor', () => {
  it('keeps small files on 4 MiB chunks', () => {
    expect(chunkSizeFor(1 * MiB)).toBe(4 * MiB);
    expect(chunkSizeFor(64 * MiB)).toBe(4 * MiB);
  });

  it('switches to 16 MiB chunks past 64 MB', () => {
    expect(chunkSizeFor(64 * MiB + 1)).toBe(16 * MiB);
    expect(chunkSizeFor(120 * MiB)).toBe(16 * MiB);
    expect(chunkSizeFor(MAX_UPLOAD_BYTES)).toBe(16 * MiB);
  });

  it('always returns a chunk Drive will accept', () => {
    for (const total of [1, 1024, 3 * MiB + 7, 64 * MiB, 120 * MiB, MAX_UPLOAD_BYTES]) {
      expect(chunkSizeFor(total) % DRIVE_ALIGNMENT).toBe(0);
    }
  });

  it('is derived from the size alone, so a resumed upload slices identically', () => {
    const total = 120 * MiB;
    expect(chunkSizeFor(total)).toBe(chunkSizeFor(total));
    // 7 full chunks + an 8 MiB remainder: 120 = 7 * 16 + 8
    expect(Math.ceil(total / chunkSizeFor(total))).toBe(8);
    expect(Math.ceil(MAX_UPLOAD_BYTES / chunkSizeFor(MAX_UPLOAD_BYTES))).toBe(13);
  });
});
