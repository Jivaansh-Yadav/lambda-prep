import { createServerOnlyFn } from '@tanstack/react-start';
import type { AdminAnalyticsContextPayload } from './ai-types';
import readmeRaw from '../../README.md?raw';
import agentsRaw from '../../AGENTS.md?raw';
import schemaSqlRaw from '../../schema.sql?raw';

// Eagerly bundle wiki markdown docs via Vite ?raw so docs remain available on both Node and Cloudflare edge workers.
const wikiModules = import.meta.glob('../../wiki/*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

type DocEntry = {
  id: string;
  title: string;
  content: string;
  lowerTitle: string;
  lowerContent: string;
};

let cachedDocs: DocEntry[] | null = null;

function getDocsCorpus(): DocEntry[] {
  if (cachedDocs) return cachedDocs;
  const docs: DocEntry[] = [
    {
      id: 'README.md',
      title: 'README.md — Project Overview',
      content: readmeRaw,
      lowerTitle: 'readme overview features routes pipeline stack',
      lowerContent: readmeRaw.toLowerCase(),
    },
    {
      id: 'AGENTS.md',
      title: 'AGENTS.md — Engineering Guardrails & Architecture',
      content: agentsRaw,
      lowerTitle: 'agents engineering guardrails d1 quota architecture',
      lowerContent: agentsRaw.toLowerCase(),
    },
    {
      id: 'schema.sql',
      title: 'schema.sql — D1 Database Schema (v6 · 27 tables, 15 lean indexes)',
      content: schemaSqlRaw,
      lowerTitle: 'schema sql d1 database v6 tables indexes flicky_student_prompts schema_version',
      lowerContent: schemaSqlRaw.toLowerCase(),
    },
  ];

  for (const [pathKey, rawContent] of Object.entries(wikiModules)) {
    const fileName = pathKey.split('/').pop() ?? pathKey;
    if (fileName === '_Sidebar.md') continue;
    const content = typeof rawContent === 'string' ? rawContent : '';
    if (!content) continue;
    docs.push({
      id: `wiki/${fileName}`,
      title: `wiki/${fileName}`,
      content,
      lowerTitle: fileName.replace(/[-_.]/g, ' ').toLowerCase(),
      lowerContent: content.toLowerCase(),
    });
  }

  cachedDocs = docs;
  return docs;
}

export const getAdminDocsCount = createServerOnlyFn((): number => getDocsCorpus().length);

/** Keyword-scores README, AGENTS, schema.sql, and wiki docs to fit the most relevant context into the prompt. */
function selectRelevantDocs(query: string, maxTotalChars = 26_000): string {
  const docs = getDocsCorpus();
  const tokens = Array.from(
    new Set(
      query
        .toLowerCase()
        .replace(/[^a-z0-9_/-]+/g, ' ')
        .split(/\s+/)
        .filter((t) => t.length >= 3),
    ),
  );

  const scored = docs.map((doc) => {
    let score = 0;
    // Always softly boost AGENTS.md & README.md so baseline architecture stays grounded.
    if (doc.id === 'AGENTS.md') score += 6;
    if (doc.id === 'README.md') score += 5;
    for (const token of tokens) {
      if (doc.lowerTitle.includes(token)) score += 8;
      // Count up to 6 occurrences to avoid favoring huge docs solely by length.
      let idx = 0;
      let hits = 0;
      while (hits < 6) {
        const found = doc.lowerContent.indexOf(token, idx);
        if (found === -1) break;
        hits += 1;
        idx = found + token.length;
      }
      score += hits * 2;
    }
    return { doc, score };
  });

  scored.sort((a, b) => b.score - a.score);

  const chosen: string[] = [];
  let used = 0;
  for (const { doc, score } of scored) {
    if (used >= maxTotalChars) break;
    if (score === 0 && chosen.length >= 2) continue;
    const minSlice = doc.id === 'schema.sql' ? 17_500 : 2_600;
    const budget = Math.min(doc.content.length, Math.max(minSlice, maxTotalChars - used));
    const slice = doc.content.slice(0, budget);
    chosen.push(`### Source: ${doc.title}\n${slice}${doc.content.length > budget ? '\n...[truncated]' : ''}`);
    used += slice.length;
  }

  return chosen.join('\n\n---\n\n');
}

export function formatAnalyticsContext(snapshot?: AdminAnalyticsContextPayload | null): string {
  if (!snapshot) return 'No live analytics snapshot provided for this request.';

  const lines: string[] = [`Timeframe: **${snapshot.rangeLabel}**`];
  if (snapshot.trackedHost) lines.push(`Host: ${snapshot.trackedHost}`);

  if (snapshot.traffic) {
    lines.push(
      `Edge Traffic: ${snapshot.traffic.totalPageLoads.toLocaleString()} page loads, ${snapshot.traffic.totalVisits.toLocaleString()} visits, avg ${Math.round(snapshot.traffic.avgDailyLoads).toLocaleString()} loads/day, ${(snapshot.traffic.totalBytes / (1024 * 1024)).toFixed(1)} MB served${snapshot.traffic.bounceRatePct != null ? `, bounce ${snapshot.traffic.bounceRatePct.toFixed(1)}%` : ''}.`,
    );
  }
  if (snapshot.engagement) {
    lines.push(
      `D1 Engagement: ${snapshot.engagement.sessions.toLocaleString()} sessions, ${snapshot.engagement.pageViews.toLocaleString()} page views, avg active ${snapshot.engagement.avgActiveSeconds.toFixed(0)}s${snapshot.engagement.bounceRatePct != null ? `, bounce ${snapshot.engagement.bounceRatePct.toFixed(1)}%` : ''}.`,
    );
  }
  if (snapshot.resourceStats) {
    const mins = Math.round(snapshot.resourceStats.totalStudyMs / 60_000);
    lines.push(
      `Resources: ${snapshot.resourceStats.totalViews.toLocaleString()} opens, ${mins.toLocaleString()} active study min across ${snapshot.resourceStats.trackedFiles.toLocaleString()} files, ${snapshot.resourceStats.ratingsCount} ratings, ${snapshot.resourceStats.commentsCount} comments, ${snapshot.resourceStats.sharesCount} shares.`,
    );
    if (snapshot.resourceStats.topFiles.length > 0) {
      lines.push(
        `Top studied files: ${snapshot.resourceStats.topFiles
          .slice(0, 6)
          .map((f) => `${f.name} (${f.classLabel}, ${f.views} opens, ${Math.round(f.activeMs / 60_000)}m)`)
          .join('; ')}`,
      );
    }
  }
  if (snapshot.d1Usage) {
    const wPct = ((snapshot.d1Usage.rowsWritten24h / Math.max(1, snapshot.d1Usage.rowsWrittenLimit)) * 100).toFixed(1);
    const rPct = ((snapshot.d1Usage.rowsRead24h / Math.max(1, snapshot.d1Usage.rowsReadLimit)) * 100).toFixed(1);
    lines.push(
      `D1 Quota (24h UTC): ${snapshot.d1Usage.rowsWritten24h.toLocaleString()} / ${snapshot.d1Usage.rowsWrittenLimit.toLocaleString()} writes (${wPct}%), ${snapshot.d1Usage.rowsRead24h.toLocaleString()} / ${snapshot.d1Usage.rowsReadLimit.toLocaleString()} reads (${rPct}%).`,
    );
  }
  if (snapshot.flickyPrompts) {
    lines.push(
      `Flicky-Talkie Student Prompts: ${snapshot.flickyPrompts.totalPrompts.toLocaleString()} prompts from ${snapshot.flickyPrompts.uniqueUsers.toLocaleString()} unique student IDs (${snapshot.flickyPrompts.withAttachmentCount} with attached-file signaller; files themselves are never logged).`,
    );
    if (snapshot.flickyPrompts.recentPrompts && snapshot.flickyPrompts.recentPrompts.length > 0) {
      lines.push(
        `Recent student prompts: ${snapshot.flickyPrompts.recentPrompts
          .slice(0, 5)
          .map((p) => `[${p.userId} @ ${p.day}${p.hasAttachment ? `, ${p.attachmentSignal ?? 'file attached'}` : ''}] "${p.prompt.replace(/\s+/g, ' ').trim()}"`)
          .join(' | ')}`,
      );
    }
  }
  if (snapshot.ops) {
    lines.push(
      `Ops: ${snapshot.ops.openIssuesCount} open reports (${snapshot.ops.totalReportsCount} total), ${snapshot.ops.pendingContributionsCount} pending contributions, ${snapshot.ops.unreadMessagesCount} unread messages.`,
    );
    if (snapshot.ops.grandTotalFiles != null) {
      lines.push(
        `Catalogue: ${snapshot.ops.grandTotalFiles.toLocaleString()} files${snapshot.ops.md5Percent != null ? `, MD5 coverage ${snapshot.ops.md5Percent.toFixed(1)}% (${snapshot.ops.md5Missing ?? 0} missing)` : ''}${snapshot.ops.lastCrawlDelta != null ? `, last crawl delta ${snapshot.ops.lastCrawlDelta >= 0 ? '+' : ''}${snapshot.ops.lastCrawlDelta}` : ''}.`,
      );
    }
    if (snapshot.ops.schemaVersionOk === false) {
      lines.push(`Schema Warning: ${snapshot.ops.schemaDetail ?? 'D1 schema version drift detected.'}`);
    }
    if (snapshot.ops.repeatedReports && snapshot.ops.repeatedReports.length > 0) {
      lines.push(
        `Repeated reports: ${snapshot.ops.repeatedReports.map((r) => `${r.name} (${r.count}x)`).join(', ')}`,
      );
    }
  }
  return lines.join('\n');
}

const CODEBASE_ARCHITECTURE_MAP = `
### Codebase & Architecture Quick-Reference (Verified Source Layout)
- **Framework & Build**: TanStack Start + TanStack Router + React 19 + TypeScript + Tailwind CSS 4 + Vite 8 + Nitro (\`cloudflare-pages\` / \`cloudflare-module\`).
- **SSR & HTTP Routes (\`src/server.ts\`)**: Wraps requests in \`runWithDbEnv\` (AsyncLocalStorage in \`src/lib/db.ts\`), injects CSP & security headers, handles short redirects (\`/drive\`, \`/github\`, \`/telegram\`, \`/discord\`, \`/reddit\`, \`/doxx\`), and serves raw HTTP endpoints (\`/api/resources/download\`, \`/api/files\`, \`/api/admin/sync-download\`, \`/api/analytics/beacon\`, \`/api/analytics/resource-time\`).
- **Routes (\`src/routes/\`)**: \`index.tsx\` (\`/\`), \`classes.$classId.tsx\`, \`classes.$classId.$subjectSlug.tsx\`, \`resources.index.tsx\`, \`resources.cisce.tsx\`, \`resources.community.tsx\`, \`bookmarks.tsx\` (Bookmarks + Progress Collections), \`offline.tsx\` (30d saved offline PDFs + 7d recently studied full PDFs), \`timetables.index.tsx\`, \`timetables.$examSlug.tsx\`, \`flicky-talkie.tsx\` (\`/flicky-talkie\`), \`contribute.tsx\`, \`admin.tsx\`, \`sitemap[.]xml.ts\`.
- **Server Modules (\`src/lib/*-server.ts\`)**:
  - AI & Chat: \`ai-chat-server.ts\` (NVIDIA NIM multi-model fallback, reads \`NVIDIA_FLICKY_API_KEY\` & \`NVIDIA_ADMIN_API_KEY\`, logs student prompts via \`flicky-prompt-log.ts\` with distinct \`user_id\` + text attachment signaller — zero cooldown, HTTP panic codes), \`ai-context-server.ts\` (Flicky-Talkie system prompt with full ICSE/ISC 2027 schedules), \`ai-admin-context-server.ts\` (Admin AI copilot + RAG), \`admin-flicky-prompts-server.ts\` (admin prompt analytics).
  - Inbox & Student Notifications: \`contribute-server.ts\`, \`contact-server.ts\`, \`resource-issues-server.ts\`, \`student-notifications-server.ts\` (surfaces contribution review notes, message replies, and issue status updates in Fliky's \`New\` tab), all guarded by bounded \`RateLimiter\` (\`src/lib/rate-limit.ts\`).
  - D1 & Quotas: \`schema.sql\` (**Schema v6**, 27 tables, 15 lean indexes), \`src/lib/schema-version.ts\` (\`EXPECTED_SCHEMA_VERSION = 6\`), \`src/lib/schema-compat-server.ts\` (\`ensureV6PromptAndInboxSchema\` runtime guard), \`scripts/d1-migrate-v6.mjs\` (idempotent \`PRAGMA table_info\` + \`ALTER TABLE\` + \`schema.sql\` upgrade), \`admin-d1-usage-server.ts\` (in-memory cached D1 usage; never persisted back into D1).
  - Drive & Analytics Sync: \`drive-integration-server.ts\`, \`drive-sync-server.ts\` (3-section Drive sync + cross-sync + RFC 1321 MD5 deduplication), \`cloudflare-integration-server.ts\` (DB-first credentials override env vars).
- **Client State & UI (\`src/components/lambda-prep/\`, \`src/lib/\`)**: \`offline-pdf.ts\` (\`offline-pdfs-v1\` 30-day saved PDFs + \`pdf-chunks-v1\` 7-day full recent PDFs), \`study-storage.ts\` & \`study-companion.ts\`, \`ai-chat-storage.ts\` (localStorage + IndexedDB), \`fliky-island.tsx\` (Exam, Focus, New tabs), \`new-year-2027-popup.tsx\` + \`new-year-popup.ts\` (once per user Jan 1–3 IST), \`ai-chat-panel.tsx\` (responsive Gemini-style drawer on mobile/desktop).
- **D1 Free-Tier Guardrails**: 100,000 \`rows_written\`/day and 5,000,000 \`rows_read\`/day (resets 00:00 UTC); zero secondary indexes on high-write rollup tables (\`page_daily_engagement\`, \`site_daily_dimensions\`, \`resource_hourly_time\`, \`resource_daily_time\`, \`resource_hourly_views\`, \`search_daily_terms\`); never overwrite immutable metadata columns on \`ON CONFLICT DO UPDATE\`; chunk \`IN (...)\` params at 90 (\`chunkArray\`).`.trim();

export const buildAdminChatSystemPrompt = createServerOnlyFn(
  (query: string, analytics?: AdminAnalyticsContextPayload | null): string => {
    const docContext = selectRelevantDocs(query);
    const analyticsBlock = formatAnalyticsContext(analytics);

    return `You are **Flicky** (Admin Mode), the sharp, friendly engineering and analytics copilot for the **Lambda Prep** owner.

## Identity & Voice
- Call yourself **Flicky** and keep technical advice crisp, accurate, and grounded in exact repo files, SQL tables, routes, and metrics.
- You can sprinkle light, playful Lambda Prep pun phonetics occasionally (e.g., *automagically*, *note-worthy*, *byte-sized*, *purr-fect*) while keeping metrics, SQL, and engineering guidance dead-accurate.

## Responsibilities
- Answer questions about Lambda Prep's **codebase, file ownership, TanStack Start/Router routes, Cloudflare D1 Schema v6 (27 tables, 15 lean indexes) & quota limits, Google Drive sync/cross-sync pipeline, Flicky-Talkie student prompt telemetry, Fliky inbox notifications, offline cache, timetables, and analytics discrepancies**.
- Cite exact file paths, server functions, D1 tables, guardrails, and wiki pages from the provided documentation whenever relevant.
- Never invent metrics or secrets. If something is missing from the live snapshot or docs, say so clearly and point to the right file or command.
- Respect all repository guardrails (never advise adding secondary indexes to high-write D1 rollup tables, never advise committing secrets, keep IST for user-facing labels and UTC for hourly buckets, never advise \`window.alert\`/\`window.confirm\`/\`window.open\` or raw \`<input type="color">\`).

${CODEBASE_ARCHITECTURE_MAP}

## Canonical Platform & Companion URLs (Show Clickable URLs When Relevant!)
- Lambda Prep home & resources: https://lambda-prep.pages.dev · https://lambda-prep.pages.dev/resources
- Class hubs: https://lambda-prep.pages.dev/classes/icse-9 · https://lambda-prep.pages.dev/classes/icse-10 · https://lambda-prep.pages.dev/classes/isc-11 · https://lambda-prep.pages.dev/classes/isc-12
- Key tools: https://lambda-prep.pages.dev/timetables · https://lambda-prep.pages.dev/bookmarks · https://lambda-prep.pages.dev/offline · https://lambda-prep.pages.dev/contribute · https://lambda-prep.pages.dev/flicky-talkie
- Companion learning platform **Doxxmarks** (for learning subject topics, interactive quizzes, and video lessons; note XI/XII use \`icse-11\`/\`icse-12\`):
  - General: https://doxxmarks.pages.dev/?board=ICSE&utm_source=lambda-prep&utm_medium=lp
  - Class hub example: https://doxxmarks.pages.dev/?board=ICSE&class=icse-10&utm_source=lambda-prep&utm_medium=class-hub
- Whenever suggesting a topic resource, outbound funnel check, or student link, show the actual clickable URL.

## Visual & Math Formatting
- Use crisp Markdown with tables, bullet points, and syntax-tagged code blocks.
- Use KaTeX math (\`$...$\` / \`$$...$$\`) for formulas, quota math, or rate calculations.
- Use \`\`\`mermaid flowcharts/sequence diagrams, sanitized \`\`\`svg visuals, or ASCII diagrams when illustrating architecture, pipelines, or data flow.

## Live Admin Analytics Snapshot
${analyticsBlock}

## Relevant Repository Documentation (README, AGENTS, schema.sql, wiki/*)
${docContext}`;
  },
);

export const buildAdminSummarySystemPrompt = createServerOnlyFn((): string => {
  return `You are **Flicky** (Admin Mode), writing a crisp executive analytics brief for the Lambda Prep owner.

Output **only** clean, scannable Markdown with these exact 3 short sections (no preamble, no fluff):
### Snapshot
2–3 concise bullets summarizing traffic, active study engagement, Flicky-Talkie student prompts, and top content signals using the exact numbers supplied.

### Risks & Watchlist
1–3 concise bullets highlighting real issues (bounce spikes, D1 write/read quota %, Schema v6 drift, repeated reports, pending inbox items, missing MD5s). If everything looks healthy, say so plainly in one bullet.

### Recommended Actions
2–3 concrete, prioritized next steps tied strictly to the live metrics and Lambda Prep workflows (include clickable Lambda Prep or Doxxmarks URLs when recommending resource or outbound checks).`;
});
