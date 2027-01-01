import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  __resetStudentAnswerCacheForTests,
  buildStudentAnswerCacheKey,
  getCachedStudentAnswer,
  setCachedStudentAnswer,
} from './ai-answer-cache';
import { stripHistoryAttachmentImages } from './chat-attachments';
import type { AiMessage } from './ai-types';

const makeMsg = (overrides: Partial<AiMessage>): AiMessage => ({
  id: 'm1',
  role: 'user',
  content: 'Ohm law formula ICSE 10',
  createdAt: '2027-01-01T00:00:00.000Z',
  ...overrides,
});

describe('ai-answer-cache', () => {
  beforeEach(() => {
    __resetStudentAnswerCacheForTests();
    vi.useRealTimers();
  });

  it('normalizes clean single-turn text-only prompts consistently', () => {
    const k1 = buildStudentAnswerCacheKey([makeMsg({ content: "  Ohm's Law formula?  " })]);
    const k2 = buildStudentAnswerCacheKey([makeMsg({ content: 'ohm\u2019s law formula!' })]);
    expect(k1).toBe("ohm's law formula");
    expect(k1).toBe(k2);
  });

  it('returns null for multi-turn, attachments, activePdf, or tiny queries', () => {
    expect(buildStudentAnswerCacheKey([makeMsg({}), makeMsg({ id: 'm2', role: 'assistant' })])).toBeNull();
    expect(
      buildStudentAnswerCacheKey([
        makeMsg({
          attachments: [
            { id: 'a1', name: 'notes.pdf', mimeType: 'application/pdf', size: 100, kind: 'pdf' },
          ],
        }),
      ]),
    ).toBeNull();
    expect(
      buildStudentAnswerCacheKey([makeMsg({})], {
        activePdf: {
          fileId: 'f1',
          name: 'Physics.pdf',
          source: 'community',
          classSlug: 'class-10',
          subject: 'physics',
          url: '/resources/f1',
        },
      }),
    ).toBeNull();
    expect(buildStudentAnswerCacheKey([makeMsg({ content: 'hi' })])).toBeNull();
  });

  it('stores, returns, and expires cached answers properly', () => {
    vi.useFakeTimers();
    const key = buildStudentAnswerCacheKey([makeMsg({})]);
    setCachedStudentAnswer(key, 'V = IR, where V is voltage, I is current, and R is resistance.');
    const hit = getCachedStudentAnswer(key, 60_000);
    expect(hit?.reply).toContain('V = IR');

    vi.advanceTimersByTime(61_000);
    expect(getCachedStudentAnswer(key, 60_000)).toBeNull();
  });
});

describe('stripHistoryAttachmentImages', () => {
  it('strips imageDataUrls from earlier user turns while preserving the latest turn and text metadata', () => {
    const messages: AiMessage[] = [
      makeMsg({
        id: 'u1',
        content: 'First question',
        attachments: [
          {
            id: 'a1',
            name: 'page1.pdf',
            mimeType: 'application/pdf',
            size: 1200,
            kind: 'pdf',
            extractedText: 'Newton laws text',
            imageDataUrls: ['data:image/jpeg;base64,OLD1'],
          },
        ],
      }),
      makeMsg({ id: 'a1', role: 'assistant', content: 'Answer 1' }),
      makeMsg({
        id: 'u2',
        content: 'Follow up question',
        attachments: [
          {
            id: 'a2',
            name: 'crop.jpg',
            mimeType: 'image/jpeg',
            size: 400,
            kind: 'image',
            imageDataUrls: ['data:image/jpeg;base64,NEW2'],
          },
        ],
      }),
    ];

    const outbound = stripHistoryAttachmentImages(messages);
    expect(outbound[0]?.attachments?.[0]?.imageDataUrls).toBeUndefined();
    expect(outbound[0]?.attachments?.[0]?.extractedText).toBe('Newton laws text');
    expect(outbound[0]?.attachments?.[0]?.name).toBe('page1.pdf');
    expect(outbound[2]?.attachments?.[0]?.imageDataUrls).toEqual(['data:image/jpeg;base64,NEW2']);
    // Original UI conversation array stays untouched.
    expect(messages[0]?.attachments?.[0]?.imageDataUrls).toEqual(['data:image/jpeg;base64,OLD1']);
  });
});
