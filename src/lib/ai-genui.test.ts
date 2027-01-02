import { describe, expect, it } from 'vitest';
import {
  extractAiActionsFromContent,
  isPdfGeneratorReplyContent,
  parseAiActionBlock,
  parseAiFlashcardBlock,
  parseAiQuizBlock,
  resolveDirectSiteControlIntent,
  stripAiActionBlocks,
  wrapBareActionJsonBlocks,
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

  it('allowlists only safe frontend actions, coerces string booleans, and validates routes', () => {
    expect(parseAiActionBlock('{"action":"set_theme","value":"dark"}')).toEqual({
      action: 'set_theme',
      value: 'dark',
      label: undefined,
    });
    expect(parseAiActionBlock('{"action":"toggle_doodles","value":"false"}')).toEqual({
      action: 'toggle_doodles',
      value: false,
      label: undefined,
    });
    expect(parseAiActionBlock('{"action":"open_fliky_tab","value":"pomodoro"}')).toEqual({
      action: 'open_fliky_tab',
      value: 'pomodoro',
      label: undefined,
    });
    expect(
      parseAiActionBlock('{"action":"control_focus_timer","value":"start","presetId":"25-5"}'),
    ).toEqual({
      action: 'control_focus_timer',
      value: 'start',
      presetId: '25-5',
      label: undefined,
    });
    expect(parseAiActionBlock('{"action":"toggle_pdf_invert","value":"on"}')).toEqual({
      action: 'toggle_pdf_invert',
      value: true,
      label: undefined,
    });
    expect(parseAiActionBlock('{"action":"navigate","to":"/fliky-talkie"}')?.to).toBe(
      '/fliky-talkie',
    );
    expect(parseAiActionBlock('{"action":"navigate","to":"https://evil.example"}')).toBeNull();
    expect(parseAiActionBlock('{"action":"eval_js","value":"alert(1)"}')).toBeNull();
  });

  it('extracts both fenced action blocks and bare JSON lines, and wraps bare action lines for Markdown', () => {
    const bareReply = 'Okay, doodles off!\n{"action": "toggle_doodles", "value": "false"}';
    expect(extractAiActionsFromContent(bareReply)).toEqual([
      { action: 'toggle_doodles', value: false, label: undefined },
    ]);
    const wrapped = wrapBareActionJsonBlocks(bareReply);
    expect(wrapped).toContain('```action\n{"action": "toggle_doodles", "value": "false"}\n```');
  });

  it('resolves clear student control prompts deterministically without false positives on academics', () => {
    expect(resolveDirectSiteControlIntent('shut up and dont grr from now')).toEqual([
      { action: 'toggle_doodles', value: false },
    ]);
    expect(resolveDirectSiteControlIntent('switch to dark mode and start focus timer')).toEqual([
      { action: 'set_theme', value: 'dark' },
      { action: 'control_focus_timer', value: 'start' },
    ]);
    expect(resolveDirectSiteControlIntent('explain the dark reaction of photosynthesis')).toEqual([]);
    expect(resolveDirectSiteControlIntent('create a pdf of optics notes from resources')).toEqual([]);
    expect(parseAiActionBlock('{"action":"navigate","to":"/resources/fake-404-page"}')).toBeNull();
    expect(parseAiActionBlock('{"action":"navigate","to":"/classes/icse-10/physics"}')?.to).toBe(
      '/classes/icse-10/physics',
    );
  });

  it('detects PDF-generator replies and strips action payloads cleanly', () => {
    const pdfReply = [
      'Here is your Optics sheet!',
      '```pdf-py',
      'doc = PdfDoc("Optics Notes")',
      'doc.save("output.pdf")',
      '```',
      '```action',
      '{"action":"navigate","to":"/resources"}',
      '```',
      '{"action":"open_fliky_tab","value":"countdown"}',
    ].join('\n');

    expect(isPdfGeneratorReplyContent(pdfReply)).toBe(true);
    expect(isPdfGeneratorReplyContent('Here is how Snell law works.')).toBe(false);

    const stripped = stripAiActionBlocks(pdfReply);
    expect(stripped).toContain('```pdf-py');
    expect(stripped).not.toContain('```action');
    expect(stripped).not.toContain('"action":"navigate"');
    expect(stripped).not.toContain('"open_fliky_tab"');
  });
});

