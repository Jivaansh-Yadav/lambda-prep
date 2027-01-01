import { describe, expect, it } from 'vitest';
import {
  NEMOTRON_LIGHTNING_MODEL,
  NEMOTRON_SUPER_VL_MODEL,
  buildAttachmentTextContext,
  deriveConversationTitle,
  isSafeImageDataUrl,
  messageHasVisualAttachments,
  normalizeAssistantMarkdown,
  sanitizeMarkdownUrl,
  selectNemotronModel,
} from './ai-markdown';

describe('ai-markdown helpers', () => {
  it('switches automatically between Lightning and Super VL based on visual attachments', () => {
    expect(selectNemotronModel(false)).toBe(NEMOTRON_LIGHTNING_MODEL);
    expect(selectNemotronModel(true)).toBe(NEMOTRON_SUPER_VL_MODEL);
    expect(
      messageHasVisualAttachments([
        { id: '1', name: 'notes.txt', mimeType: 'text/plain', size: 100, kind: 'text', extractedText: 'hi' },
      ]),
    ).toBe(false);
    expect(
      messageHasVisualAttachments([
        {
          id: '2',
          name: 'diagram.png',
          mimeType: 'image/png',
          size: 2048,
          kind: 'image',
          imageDataUrls: ['data:image/png;base64,AAAA'],
        },
      ]),
    ).toBe(true);
  });

  it('normalizes LaTeX brackets, mermaid fences, tables, and unclosed code fences', () => {
    const raw = `<think>hidden reasoning</think>\nFormula: \\(a^2 + b^2 = c^2\\)\n\\[E = mc^2\\]\nHere is a table:\n| A | B |\n| - | - |\n| 1 | 2 |\n\`\`\`mermaidjs\ngraph TD\n  A-->B`;
    const fixed = normalizeAssistantMarkdown(raw);
    expect(fixed).not.toContain('<think>');
    expect(fixed).toContain('$a^2 + b^2 = c^2$');
    expect(fixed).toContain('$$\nE = mc^2\n$$');
    expect(fixed).toContain('```mermaid');
    expect(fixed.match(/```/g)?.length).toBe(2);
    expect(fixed).toContain('\n\n| A | B |');
  });

  it('unwraps backtick-wrapped display and inline LaTeX outside fenced code blocks', () => {
    const raw = [
      '- Ohm law: `$$ V = IR $$`',
      '- Inline: `$ P = VI $`',
      '- Parallel: `$$ \\dfrac{1}{R_P} = \\dfrac{1}{R_1}',
    ].join('\n');
    const fixed = normalizeAssistantMarkdown(raw);
    expect(fixed).toContain('$$\nV = IR\n$$');
    expect(fixed).toContain('$P = VI$');
    expect(fixed).toContain('$$\n\\dfrac{1}{R_P} = \\dfrac{1}{R_1}\n$$');
    expect(fixed).not.toContain('`$$');
  });

  it('blocks unsafe markdown URLs and invalid image data URLs', () => {
    expect(sanitizeMarkdownUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizeMarkdownUrl('data:text/html,<script>alert(1)</script>')).toBeNull();
    expect(sanitizeMarkdownUrl('//evil.example/x')).toBeNull();
    expect(sanitizeMarkdownUrl('/resources/cisce')).toBe('/resources/cisce');
    expect(sanitizeMarkdownUrl('https://lambda-prep.pages.dev/bookmarks')).toBe(
      'https://lambda-prep.pages.dev/bookmarks',
    );
    expect(isSafeImageDataUrl('data:image/svg+xml;base64,AAAA')).toBe(false);
    expect(isSafeImageDataUrl('data:image/jpeg;base64,/9j/4AAQ')).toBe(true);
  });

  it('derives clean titles and builds attachment text context', () => {
    expect(deriveConversationTitle('   Explain   Ohm law in simple steps  ')).toBe(
      'Explain Ohm law in simple steps',
    );
    const ctx = buildAttachmentTextContext([
      {
        id: 'p1',
        name: 'physics.pdf',
        mimeType: 'application/pdf',
        size: 5000,
        kind: 'pdf',
        metaLabel: '2 pages',
        extractedText: 'Force equals mass times acceleration.',
      },
    ]);
    expect(ctx).toContain('[Attached PDF: physics.pdf (2 pages)]');
    expect(ctx).toContain('Force equals mass times acceleration.');
  });
});
