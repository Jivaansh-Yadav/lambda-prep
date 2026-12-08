import { describe, expect, it } from 'vitest';
import { UPLOAD_CHUNK_SIZE } from './contribute-upload-client';
import { MAX_UPLOAD_BYTES, MAX_UPLOAD_LABEL } from './upload-policy';

const MiB = 1024 * 1024;
/** Drive's resumable protocol: every chunk but the last must be a multiple
 * of 256 KiB. */
const DRIVE_ALIGNMENT = 256 * 1024;

describe('contribution upload limits', () => {
  it('allows 50 MB and nothing larger', () => {
    expect(MAX_UPLOAD_BYTES).toBe(50 * MiB);
    expect(MAX_UPLOAD_LABEL).toBe('50 MB');
  });

  it('uses a chunk Drive will accept', () => {
    expect(UPLOAD_CHUNK_SIZE % DRIVE_ALIGNMENT).toBe(0);
  });

  it('splits the largest allowed file into a handful of requests', () => {
    expect(Math.ceil(MAX_UPLOAD_BYTES / UPLOAD_CHUNK_SIZE)).toBe(13);
  });
});
