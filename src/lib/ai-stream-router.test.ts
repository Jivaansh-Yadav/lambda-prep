import { describe, expect, it } from 'vitest';
import {
  NEMOTRON_LIGHTNING_MODEL,
  NEMOTRON_SUPER_VL_MODEL,
  STREAM_MODEL_IDS,
} from './ai-markdown';
import {
  ROUTE_QUEUES,
  adaptMessagesForModel,
  resolveCandidateQueue,
} from './ai-stream-router';

describe('ai-stream-router model IDs and fallback safety', () => {
  it('uses full canonical NVIDIA NIM model IDs across all route queues', () => {
    expect(STREAM_MODEL_IDS.nimLightning).toBe(`nim:${NEMOTRON_LIGHTNING_MODEL}`);
    expect(STREAM_MODEL_IDS.nimSuperVl).toBe(`nim:${NEMOTRON_SUPER_VL_MODEL}`);
    expect(ROUTE_QUEUES['text-only']).toContain(STREAM_MODEL_IDS.nimLightning);
    expect(ROUTE_QUEUES['pdf-text']).toContain(STREAM_MODEL_IDS.groqStrong);
    expect(ROUTE_QUEUES['vision']).toEqual([
      STREAM_MODEL_IDS.nimSuperVl,
      STREAM_MODEL_IDS.groqVision,
    ]);
    expect(ROUTE_QUEUES.admin[0]).toBe(STREAM_MODEL_IDS.nimSuperVl);
  });

  it('honors admin preferredModel and excludeModels while preserving a fallback', () => {
    expect(
      resolveCandidateQueue('admin', {
        isAdmin: true,
        preferredModel: STREAM_MODEL_IDS.groqStrong,
      })[0],
    ).toBe(STREAM_MODEL_IDS.groqStrong);

    expect(
      resolveCandidateQueue('text-only', {
        excludeModels: [STREAM_MODEL_IDS.groqFast],
      }),
    ).toEqual([STREAM_MODEL_IDS.nimLightning, STREAM_MODEL_IDS.groqStrong]);

    // Never returns an empty queue even if all models are excluded.
    expect(
      resolveCandidateQueue('vision', {
        excludeModels: [...ROUTE_QUEUES.vision],
      }),
    ).toEqual([...ROUTE_QUEUES.vision]);
  });

  it('strips image_url blocks when adapting messages for text-only models and preserves them for vision models', () => {
    const multimodalMessages = [
      { role: 'system', content: 'You are Fliky.' },
      {
        role: 'user',
        content: [
          { type: 'text', text: 'Explain this diagram.' },
          { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,abc123' } },
        ],
      },
    ];

    expect(adaptMessagesForModel(multimodalMessages, STREAM_MODEL_IDS.nimSuperVl)).toBe(
      multimodalMessages,
    );
    expect(adaptMessagesForModel(multimodalMessages, STREAM_MODEL_IDS.groqVision)).toBe(
      multimodalMessages,
    );

    const adaptedText = adaptMessagesForModel(
      multimodalMessages,
      STREAM_MODEL_IDS.groqFast,
    ) as Array<{ role: string; content: unknown }>;
    expect(adaptedText[0]).toEqual(multimodalMessages[0]);
    expect(typeof adaptedText[1]?.content).toBe('string');
    expect(adaptedText[1]?.content).toContain('Explain this diagram.');
    expect(adaptedText[1]?.content).toContain('1 image attachment omitted');
  });
});
