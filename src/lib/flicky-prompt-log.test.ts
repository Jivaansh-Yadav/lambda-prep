import { describe, expect, it } from 'vitest';
import {
  MAX_LOGGED_PROMPT_LENGTH,
  buildAttachmentSignal,
  buildServerFallbackUserId,
  extractLatestStudentPrompt,
  normalizeFlickyPromptOutcome,
  sanitizeFlickyUserId,
  sanitizeLoggedPromptText,
} from './flicky-prompt-log';
import type { AiAttachment, AiMessage } from './ai-types';

describe('sanitizeFlickyUserId', () => {
  it('accepts alphanumeric, underscore, and hyphen IDs of valid length', () => {
    expect(sanitizeFlickyUserId('stu_abc123def456')).toBe('stu_abc123def456');
    expect(sanitizeFlickyUserId('  user-99_test  ')).toBe('user-99_test');
  });

  it('rejects too-short, too-long, empty, or unsafe strings', () => {
    expect(sanitizeFlickyUserId('')).toBeNull();
    expect(sanitizeFlickyUserId('abc')).toBeNull();
    expect(sanitizeFlickyUserId('bad id with spaces')).toBeNull();
    expect(sanitizeFlickyUserId('stu_id;DROP TABLE')).toBeNull();
    expect(sanitizeFlickyUserId('a'.repeat(80))).toBeNull();
    expect(sanitizeFlickyUserId(null)).toBeNull();
  });
});

describe('buildServerFallbackUserId', () => {
  it('hashes an IP deterministically without leaking raw IP digits', () => {
    const id1 = buildServerFallbackUserId('203.0.113.42');
    const id2 = buildServerFallbackUserId('203.0.113.42');
    const id3 = buildServerFallbackUserId('198.51.100.7');
    expect(id1).toBe(id2);
    expect(id1).not.toBe(id3);
    expect(id1.startsWith('anon_')).toBe(true);
    expect(id1).not.toContain('203.0.113.42');
    expect(sanitizeFlickyUserId(id1)).toBe(id1);
  });
});

describe('buildAttachmentSignal', () => {
  const samplePdf: AiAttachment = {
    id: 'a1',
    name: 'secret-notes.pdf',
    mimeType: 'application/pdf',
    size: 4096,
    kind: 'pdf',
    extractedText: 'Full PDF contents should never appear in signal',
  };
  const sampleImg: AiAttachment = {
    id: 'a2',
    name: 'screenshot.png',
    mimeType: 'image/png',
    size: 2048,
    kind: 'image',
    imageDataUrls: ['data:image/png;base64,AAAA'],
  };

  it('returns false / null when no attachments exist', () => {
    expect(buildAttachmentSignal(undefined)).toEqual({
      hasAttachment: false,
      attachmentSignal: null,
    });
    expect(buildAttachmentSignal([])).toEqual({
      hasAttachment: false,
      attachmentSignal: null,
    });
  });

  it('builds a text-only signaller without leaking filenames or contents', () => {
    const single = buildAttachmentSignal([samplePdf]);
    expect(single.hasAttachment).toBe(true);
    expect(single.attachmentSignal).toBe('File attached (PDF)');
    expect(single.attachmentSignal).not.toContain('secret-notes.pdf');
    expect(single.attachmentSignal).not.toContain('Full PDF contents');

    const multi = buildAttachmentSignal([sampleImg, samplePdf]);
    expect(multi.hasAttachment).toBe(true);
    expect(multi.attachmentSignal).toBe('2 files attached (Image, PDF)');
    expect(multi.attachmentSignal).not.toContain('AAAA');
  });
});

describe('extractLatestStudentPrompt', () => {
  it('extracts only the latest user message text + attachment signal', () => {
    const msgs: AiMessage[] = [
      { id: '1', role: 'user', content: 'First prompt', createdAt: '2026-01-01T00:00:00Z' },
      { id: '2', role: 'assistant', content: 'First reply', createdAt: '2026-01-01T00:00:01Z' },
      {
        id: '3',
        role: 'user',
        content: '  Solve Q4 from this paper  ',
        createdAt: '2026-01-01T00:00:02Z',
        attachments: [
          {
            id: 'x1',
            name: 'physics.png',
            mimeType: 'image/png',
            size: 1200,
            kind: 'image',
            imageDataUrls: ['data:image/png;base64,XYZ'],
          },
        ],
      },
    ];

    expect(extractLatestStudentPrompt(msgs)).toEqual({
      prompt: 'Solve Q4 from this paper',
      hasAttachment: true,
      attachmentSignal: 'File attached (Image)',
    });
  });

  it('handles attachment-only turns and caps very long prompts', () => {
    const longPrompt = 'x'.repeat(MAX_LOGGED_PROMPT_LENGTH + 250);
    expect(sanitizeLoggedPromptText(longPrompt).length).toBe(MAX_LOGGED_PROMPT_LENGTH);

    const attachmentOnly: AiMessage[] = [
      {
        id: '1',
        role: 'user',
        content: '   ',
        createdAt: '2026-01-01T00:00:00Z',
        attachments: [
          { id: 'f1', name: 'doc.pdf', mimeType: 'application/pdf', size: 100, kind: 'pdf' },
        ],
      },
    ];
    expect(extractLatestStudentPrompt(attachmentOnly)).toEqual({
      prompt: '',
      hasAttachment: true,
      attachmentSignal: 'File attached (PDF)',
    });
  });
});

describe('normalizeFlickyPromptOutcome', () => {
  it('stores genuine 2xx outcomes as responded=1 with exact status', () => {
    expect(normalizeFlickyPromptOutcome({ ok: true })).toEqual({
      responded: 1,
      httpStatus: 200,
    });
    expect(normalizeFlickyPromptOutcome({ ok: true, httpStatus: 200 })).toEqual({
      responded: 1,
      httpStatus: 200,
    });
    expect(normalizeFlickyPromptOutcome({ ok: true, httpStatus: 206 })).toEqual({
      responded: 1,
      httpStatus: 206,
    });
  });

  it('preserves exact non-2xx HTTP error statuses and always sets responded=0', () => {
    for (const code of [400, 401, 403, 429, 499, 500, 502, 503, 504]) {
      expect(normalizeFlickyPromptOutcome({ ok: false, httpStatus: code })).toEqual({
        responded: 0,
        httpStatus: code,
      });
    }
  });

  it('never marks error statuses or errorCodes as responded=1 even if ok=true', () => {
    expect(normalizeFlickyPromptOutcome({ ok: true, httpStatus: 429 })).toEqual({
      responded: 0,
      httpStatus: 429,
    });
    expect(normalizeFlickyPromptOutcome({ ok: true, httpStatus: 502 })).toEqual({
      responded: 0,
      httpStatus: 502,
    });
    expect(normalizeFlickyPromptOutcome({ ok: true, errorCode: 'upstream' })).toEqual({
      responded: 0,
      httpStatus: null,
    });
  });

  it('maps missing status codes from known errorCodes and leaves unknown failures null', () => {
    expect(normalizeFlickyPromptOutcome({ ok: false, errorCode: 'missing_key' })).toEqual({
      responded: 0,
      httpStatus: 503,
    });
    expect(normalizeFlickyPromptOutcome({ ok: false, errorCode: 'invalid_input' })).toEqual({
      responded: 0,
      httpStatus: 400,
    });
    expect(normalizeFlickyPromptOutcome({ ok: false, errorCode: 'unauthorized' })).toEqual({
      responded: 0,
      httpStatus: 401,
    });
    expect(normalizeFlickyPromptOutcome({ ok: false, errorCode: 'rate_limited' })).toEqual({
      responded: 0,
      httpStatus: 429,
    });
    expect(normalizeFlickyPromptOutcome({ ok: false, errorCode: 'upstream' })).toEqual({
      responded: 0,
      httpStatus: null,
    });
    expect(normalizeFlickyPromptOutcome({ ok: false })).toEqual({
      responded: 0,
      httpStatus: null,
    });
  });
});

