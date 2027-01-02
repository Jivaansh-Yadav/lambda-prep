import { describe, expect, it } from 'vitest';
import {
  buildAdminSummarySystemPrompt,
  buildAdminSummaryUserPrompt,
  computeUtcDailyProjection,
} from './ai-admin-context-server';
import type { AdminAnalyticsContextPayload } from './ai-types';

describe('admin analytics summary prompt', () => {
  const fixedNow = new Date('2027-01-02T12:00:00.000Z');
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
    functionsUsage: {
      requests24h: 30_000,
      dailyLimit: 100_000,
      errorRatePct: 0.42,
    },
    flickyPrompts: {
      totalPrompts: 145,
      uniqueUsers: 39,
      withAttachmentCount: 12,
      recentPrompts: [
        {
          userId: 'stu-1',
          hasAttachment: false,
          attachmentSignal: null,
          day: '2027-01-02',
          prompt: 'SECRET_STUDENT_PROMPT_TEXT_MUST_NOT_APPEAR',
        },
      ],
    },
    ops: {
      openIssuesCount: 2,
      totalReportsCount: 5,
      pendingContributionsCount: 1,
      unreadMessagesCount: 3,
      schemaVersionOk: true,
    },
  };

  it('projects UTC end-of-day usage accurately and avoids tiny-window spikes', () => {
    const noon = computeUtcDailyProjection(30_000, 100_000, fixedNow);
    expect(noon.elapsedHours).toBeCloseTo(12, 4);
    expect(noon.projectedTotal).toBe(60_000);
    expect(noon.currentPct).toBeCloseTo(30, 4);
    expect(noon.projectedPct).toBeCloseTo(60, 4);

    const earlyUtc = computeUtcDailyProjection(1_000, 100_000, new Date('2027-01-02T00:01:00.000Z'));
    expect(earlyUtc.elapsedHours).toBe(0.25);
    expect(earlyUtc.projectedTotal).toBe(96_000);
  });

  it('includes live analytics and projected quota usages while excluding code and raw prompt strings', () => {
    const prompt = buildAdminSummaryUserPrompt(sampleAnalytics, fixedNow);
    expect(prompt).toContain('Last 7 days');
    expect(prompt).toContain('4,200 page loads');
    expect(prompt).toContain('42,000 / 100,000 writes');
    expect(prompt).toContain('projected 84,000 / 84.0% EOD');
    expect(prompt).toContain('30,000 / 100,000 calls');
    expect(prompt).toContain('projected 60,000 / 60.0% EOD');
    expect(prompt).toContain('no code files are attached');
    expect(prompt).toContain('145 prompts from 39 unique student IDs');
    expect(prompt).not.toContain('SECRET_STUDENT_PROMPT_TEXT_MUST_NOT_APPEAR');
    expect(prompt).not.toContain('<file path=');
    expect(prompt).not.toContain('<directory_structure>');
    expect(prompt).not.toContain('AGENTS.md');
    expect(prompt).not.toContain('README.md');
    expect(prompt).not.toContain('CREATE TABLE');
  });

  it('instructs the model to stay concise, report projected quotas, and highlight the core root problem', () => {
    const systemPrompt = buildAdminSummarySystemPrompt();
    expect(systemPrompt).toContain('### Key Analytics');
    expect(systemPrompt).toContain('### Core Root Problem');
    expect(systemPrompt).toContain('### Next Steps');
    expect(systemPrompt).toContain('projected end-of-UTC-day');
    expect(systemPrompt).toContain('Do not discuss source code');
  });
});
