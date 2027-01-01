import { describe, expect, it } from 'vitest';
import {
  parseAiActionBlock,
  parseAiFlashcardBlock,
  parseAiQuizBlock,
} from './ai-genui';

describe('ai-genui parsers', () => {
  it('parses multi-question quiz JSON and string answers cleanly', () => {
    const quiz = parseAiQuizBlock(
      JSON.stringify({
        title: 'Current Electricity Quiz',
        questions: [
          {
            question: 'SI unit of resistance?',
            options: ['Volt', 'Ohm', 'Ampere', 'Watt'],
            answer: 'Ohm',
            explanation: 'R = V/I, measured in ohms.',
          },
        ],
      }),
    );
    expect(quiz?.title).toBe('Current Electricity Quiz');
    expect(quiz?.questions).toHaveLength(1);
    expect(quiz?.questions[0]?.answer).toBe(1);
  });

  it('parses flashcard deck JSON and rejects malformed blocks', () => {
    const deck = parseAiFlashcardBlock(
      JSON.stringify({
        title: 'Optics',
        cards: [{ front: 'Snell law?', back: 'n1 sin i = n2 sin r' }],
      }),
    );
    expect(deck?.cards).toHaveLength(1);
    expect(parseAiFlashcardBlock('{bad json')).toBeNull();
  });

  it('allowlists only safe frontend actions and internal routes', () => {
    expect(parseAiActionBlock('{"action":"set_theme","value":"dark"}')).toEqual({
      action: 'set_theme',
      value: 'dark',
      label: undefined,
    });
    expect(parseAiActionBlock('{"action":"navigate","to":"/fliky-talkie"}')?.to).toBe(
      '/fliky-talkie',
    );
    expect(parseAiActionBlock('{"action":"navigate","to":"https://evil.example"}')).toBeNull();
    expect(parseAiActionBlock('{"action":"eval_js","value":"alert(1)"}')).toBeNull();
  });
});
