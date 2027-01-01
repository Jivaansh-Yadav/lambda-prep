import { describe, expect, it } from 'vitest';
import {
  buildAdminSummarySystemPrompt,
  buildAdminSummaryUserPrompt,
} from './ai-admin-context-server';
import type { AdminAnalyticsContextPayload } from './ai-types';

describe('admin analytics summary prompt', () => {
  const sampleAnalytics: AdminAnalyticsContextPayload = {
    rangeLabel: 'Last 7 days',
    trackedHost: 'lambda-prep.pages.dev',
    traffic: {
      totalPageLoads: 4200,
      totalVisits: 1850,
      avgDailyLoads: 600,
      totalBytes: 120 * 1024 * 1024,
      bounceRatePct: 68.4,
    },
    engagement: {
      sessions: 1410,
      pageViews: 3100,
      avgActiveSeconds: 82,
      bounceRatePct: 64.2,
    },
    d1Usage: {
      rowsWritten24h: 42_000,
      rowsWrittenLimit: 100_000,
      rowsRead24h: 850_000,
      rowsReadLimit: 5_000_000,
    },
    ops: {
      openIssuesCount: 2,
      totalReportsCount: 5,
      pendingContributionsCount: 1,
      unreadMessagesCount: 3,
      schemaVersionOk: true,
    },
  };

  it('includes live analytics numbers and excludes codebase/repomix content', () => {
    const prompt = buildAdminSummaryUserPrompt(sampleAnalytics);
    expect(prompt).toContain('Last 7 days');
    expect(prompt).toContain('4,200 page loads');
    expect(prompt).toContain('42,000 / 100,000 writes');
    expect(prompt).toContain('no code files are attached');
    expect(prompt).not.toContain('<file path=');
    expect(prompt).not.toContain('<directory_structure>');
    expect(prompt).not.toContain('AGENTS.md');
    expect(prompt).not.toContain('README.md');
    expect(prompt).not.toContain('CREATE TABLE');
  });

  it('instructs the model to stay concise and highlight the core root problem', () => {
    const systemPrompt = buildAdminSummarySystemPrompt();
    expect(systemPrompt).toContain('### Key Analytics');
    expect(systemPrompt).toContain('### Core Root Problem');
    expect(systemPrompt).toContain('### Next Steps');
    expect(systemPrompt).toContain('Do not discuss source code');
  });
});
