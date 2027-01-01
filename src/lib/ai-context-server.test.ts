import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildFlickySystemPrompt } from './ai-context-server';
import { buildAdminChatSystemPrompt, formatAnalyticsContext } from './ai-admin-context-server';
import { EXPECTED_SCHEMA_VERSION } from './schema-version';

describe('AI context builders & Schema v6 grounding', () => {
  it('keeps Fliky prompt compact with only Doxxmarks, Lambda Prep, and raw LaTeX rules', () => {
    const prompt = buildFlickySystemPrompt();
    expect(prompt).toContain('**Fliky**');
    expect(prompt).not.toContain('Flicky');
    expect(prompt).toContain('doxxmarks.pages.dev');
    expect(prompt).toContain('lambda-prep.pages.dev/resources');
    expect(prompt).toContain('/fliky-talkie');
    expect(prompt).toContain('Never** wrap LaTeX or formulas in backticks');
    expect(prompt.length).toBeLessThan(2500);
  });

  it('includes Schema v6, full codebase architecture map, and schema_version in Admin AI prompt', () => {
    const prompt = buildAdminChatSystemPrompt('Explain schema_version, flicky_student_prompts, and D1 indexes');
    expect(prompt).toContain('Schema v6 (27 tables, 15 lean indexes)');
    expect(prompt).toContain('Codebase & Architecture Quick-Reference');
    expect(prompt).toContain('flicky_student_prompts');
    expect(prompt).toContain('schema_version');
    expect(prompt).toContain('scripts/d1-migrate-v6.mjs');
  });

  it('formats flickyPrompts telemetry cleanly inside Admin analytics snapshot', () => {
    const formatted = formatAnalyticsContext({
      rangeLabel: 'Last 7 days',
      flickyPrompts: {
        totalPrompts: 42,
        uniqueUsers: 11,
        withAttachmentCount: 9,
        recentPrompts: [
          {
            userId: 'u_abc123',
            hasAttachment: true,
            attachmentSignal: 'File attached (PDF)',
            day: '2026-12-31',
            prompt: 'Explain Faraday law',
          },
        ],
      },
    });
    expect(formatted).toContain('42 prompts from 11 unique student IDs');
    expect(formatted).toContain('9 with attached-file signaller');
    expect(formatted).toContain('[u_abc123 @ 2026-12-31, File attached (PDF)]');
  });

  it('keeps schema.sql synchronized with EXPECTED_SCHEMA_VERSION (27 tables, 15 indexes)', () => {
    const sql = readFileSync('schema.sql', 'utf8');
    const tables = [...sql.matchAll(/CREATE TABLE IF NOT EXISTS\s+([a-z0-9_]+)/gi)].map((m) => m[1]);
    const indexes = [...sql.matchAll(/CREATE INDEX IF NOT EXISTS\s+([a-z0-9_]+)/gi)].map((m) => m[1]);
    expect(EXPECTED_SCHEMA_VERSION).toBe(6);
    expect(tables).toHaveLength(27);
    expect(indexes).toHaveLength(15);
    expect(sql).toContain('1,\n  6,');
  });
});
