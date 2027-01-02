import { createServerOnlyFn } from '@tanstack/react-start';
import type { AdminAnalyticsContextPayload, AiSourceItem } from './ai-types';
import readmeRaw from '../../README.md?raw';
import agentsRaw from '../../AGENTS.md?raw';
import schemaSqlRaw from '../../schema.sql?raw';
import repomixXmlRaw from '../data/admin-repomix-context.xml?raw';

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

type RepomixFileEntry = {
  path: string;
  content: string;
  lowerPath: string;
  lowerContent: string;
};

let cachedDocs: DocEntry[] | null = null;
let cachedRepomix: { directoryStructure: string; files: RepomixFileEntry[] } | null = null;

function getRepomixCorpus(): { directoryStructure: string; files: RepomixFileEntry[] } {
  if (cachedRepomix) return cachedRepomix;
  const dirMatch = /<directory_structure>([\s\S]*?)<\/directory_structure>/i.exec(repomixXmlRaw);
  const directoryStructure = dirMatch?.[1]?.trim() ?? '';

  const files: RepomixFileEntry[] = [];
  const fileRe = /<file path="([^"]+)">([\s\S]*?)<\/file>/g;
  let match: RegExpExecArray | null;
  while ((match = fileRe.exec(repomixXmlRaw)) !== null) {
    const filePath = (match[1] ?? '').trim();
    const content = (match[2] ?? '').trim();
    if (!filePath || !content) continue;
    // Skip duplicate schema.sql because full schema.sql is already included in docs corpus.
    if (filePath === 'schema.sql') continue;
    files.push({
      path: filePath,
      content,
      lowerPath: filePath.toLowerCase(),
      lowerContent: content.toLowerCase(),
    });
  }

  cachedRepomix = { directoryStructure, files };
  return cachedRepomix;
}

/** Returns all packed code file paths available for explicit injection in Admin Fliky. */
export const getAdminRepomixFileList = createServerOnlyFn((): string[] =>
  getRepomixCorpus()
    .files.map((f) => f.path)
    .sort((a, b) => a.localeCompare(b)),
);

/** Detects when an admin question explicitly asks about code, files, bugs, SQL, routes, or internals. */
export function isTechnicalCodeQuery(query: string): boolean {
  return /\b(code|codebase|file|files|function|fn|component|route|routes|server\.ts|tsx|ts|mjs|sql|schema|table|index|migration|bug|error|fix|stack|cache|ttl|endpoint|api|sse|stream|worker|nitro|vite|wrangler|repomix|hook|module|import|export|prompt|regex|parse|rate.?limit|auth|passcode|cookie|beacon|cron|sync|hash|md5|nemotron|searxng|pdf-reader|pdf-page|ai-chat|ai-stream|admin-stats)\b|\.tsx?\b|\.mjs\b|\.sql\b/i.test(
    query,
  );
}

/**
 * Selects Repomix XML code files strictly when explicitly requested via the Admin file picker
 * OR when smart hybrid routing detects a technical/code-level question.
 */
function selectRelevantRepomixFiles(
  query: string,
  selectedFiles?: readonly string[] | null,
  maxTotalChars = 15_000,
): { xml: string; matchedPaths: string[]; injectedCount: number } {
  const { directoryStructure, files } = getRepomixCorpus();
  const byPath = new Map(files.map((f) => [f.path, f]));
  const explicitSet = new Set<string>();
  const sections: string[] = [];
  const matchedPaths: string[] = [];
  let used = 0;

  // 1. Honor explicitly injected files first (validated strictly against known Repomix paths).
  if (selectedFiles && selectedFiles.length > 0) {
    for (const rawPath of selectedFiles.slice(0, 8)) {
      const file = byPath.get(rawPath);
      if (!file || explicitSet.has(file.path)) continue;
      explicitSet.add(file.path);
      const budget = Math.min(file.content.length, Math.max(1_800, maxTotalChars - used));
      if (budget <= 0) break;
      const slice = file.content.slice(0, budget);
      sections.push(
        `<file path="${file.path}">\n${slice}${file.content.length > budget ? '\n// ...[truncated]' : ''}\n</file>`,
      );
      matchedPaths.push(file.path);
      used += slice.length;
    }
    return {
      xml: sections.join('\n\n'),
      matchedPaths,
      injectedCount: matchedPaths.length,
    };
  }

  // 2. Hybrid routing: skip Repomix XML on general/analytics questions for maximum speed.
  if (!isTechnicalCodeQuery(query)) {
    return { xml: '', matchedPaths: [], injectedCount: 0 };
  }

  const tokens = Array.from(
    new Set(
      query
        .toLowerCase()
        .replace(/[^a-z0-9_/-]+/g, ' ')
        .split(/\s+/)
        .filter((t) => t.length >= 3),
    ),
  );

  const scored = files.map((file) => {
    let score = 0;
    for (const token of tokens) {
      if (file.lowerPath.includes(token)) score += 10;
      let idx = 0;
      let hits = 0;
      while (hits < 5) {
        const found = file.lowerContent.indexOf(token, idx);
        if (found === -1) break;
        hits += 1;
        idx = found + token.length;
      }
      score += hits * 2;
    }
    return { file, score };
  });

  scored.sort((a, b) => b.score - a.score);

  const wantsLayout = /\b(file|folder|structure|where|route|module|tree|codebase|repomix)\b/i.test(query);
  if (wantsLayout && directoryStructure) {
    const treeSlice = directoryStructure.slice(0, 3_000);
    sections.push(`<directory_structure>\n${treeSlice}\n</directory_structure>`);
    used += treeSlice.length;
  }

  for (const { file, score } of scored) {
    if (used >= maxTotalChars || matchedPaths.length >= 6) break;
    if (score === 0 && matchedPaths.length >= 1) continue;
    const budget = Math.min(file.content.length, Math.max(1_400, maxTotalChars - used));
    const slice = file.content.slice(0, budget);
    sections.push(
      `<file path="${file.path}">\n${slice}${file.content.length > budget ? '\n// ...[truncated]' : ''}\n</file>`,
    );
    matchedPaths.push(file.path);
    used += slice.length;
  }

  return {
    xml: sections.join('\n\n'),
    matchedPaths,
    injectedCount: matchedPaths.length,
  };
}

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
      title: 'schema.sql — D1 Database Schema (v7 · 28 tables, 16 lean indexes)',
      content: schemaSqlRaw,
      lowerTitle: 'schema sql d1 database v7 tables indexes flicky_student_prompts student_streaks schema_version',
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
function selectRelevantDocs(query: string, maxTotalChars = 22_000): { text: string; docIds: string[] } {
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
  const docIds: string[] = [];
  let used = 0;
  for (const { doc, score } of scored) {
    if (used >= maxTotalChars) break;
    if (score === 0 && chosen.length >= 2) continue;
    const minSlice = doc.id === 'schema.sql' ? 14_000 : 2_600;
    const budget = Math.min(doc.content.length, Math.max(minSlice, maxTotalChars - used));
    const slice = doc.content.slice(0, budget);
    chosen.push(`### Source: ${doc.title}\n${slice}${doc.content.length > budget ? '\n...[truncated]' : ''}`);
    docIds.push(doc.id);
    used += slice.length;
  }

  return { text: chosen.join('\n\n---\n\n'), docIds };
}

export interface QuotaDailyProjection {
  elapsedHours: number;
  projectedTotal: number;
  currentPct: number;
  projectedPct: number;
}

/** Projects end-of-UTC-day usage from the current UTC day's elapsed pace. */
export function computeUtcDailyProjection(
  used: number,
  limit: number,
  now: Date = new Date(),
): QuotaDailyProjection {
  const safeUsed = Math.max(0, used);
  const safeLimit = Math.max(1, limit);
  const elapsedMs =
    now.getUTCHours() * 3_600_000 +
    now.getUTCMinutes() * 60_000 +
    now.getUTCSeconds() * 1_000 +
    now.getUTCMilliseconds();
  // Floor elapsed time at 15 minutes so the first few seconds after 00:00 UTC don't spike wildly.
  const elapsedHours = Math.max(0.25, elapsedMs / 3_600_000);
  const projectedTotal = Math.round((safeUsed / elapsedHours) * 24);
  return {
    elapsedHours,
    projectedTotal,
    currentPct: (safeUsed / safeLimit) * 100,
    projectedPct: (projectedTotal / safeLimit) * 100,
  };
}

export function formatAnalyticsContext(
  snapshot?: AdminAnalyticsContextPayload | null,
  options?: { includeRecentPromptText?: boolean; now?: Date },
): string {
  if (!snapshot) return 'No live analytics snapshot provided for this request.';

  const includeRecentPromptText = options?.includeRecentPromptText ?? true;
  const now = options?.now ?? new Date();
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
    const wProj = computeUtcDailyProjection(
      snapshot.d1Usage.rowsWritten24h,
      snapshot.d1Usage.rowsWrittenLimit,
      now,
    );
    const rProj = computeUtcDailyProjection(
      snapshot.d1Usage.rowsRead24h,
      snapshot.d1Usage.rowsReadLimit,
      now,
    );
    lines.push(
      `D1 Quota (24h UTC): ${snapshot.d1Usage.rowsWritten24h.toLocaleString()} / ${snapshot.d1Usage.rowsWrittenLimit.toLocaleString()} writes (${wProj.currentPct.toFixed(1)}%, projected ${wProj.projectedTotal.toLocaleString()} / ${wProj.projectedPct.toFixed(1)}% EOD), ${snapshot.d1Usage.rowsRead24h.toLocaleString()} / ${snapshot.d1Usage.rowsReadLimit.toLocaleString()} reads (${rProj.currentPct.toFixed(1)}%, projected ${rProj.projectedTotal.toLocaleString()} / ${rProj.projectedPct.toFixed(1)}% EOD).`,
    );
  }
  if (snapshot.functionsUsage) {
    const fProj = computeUtcDailyProjection(
      snapshot.functionsUsage.requests24h,
      snapshot.functionsUsage.dailyLimit,
      now,
    );
    const errSuffix =
      snapshot.functionsUsage.errorRatePct != null
        ? `, error rate ${snapshot.functionsUsage.errorRatePct.toFixed(2)}%`
        : '';
    lines.push(
      `Server/Pages Functions Quota (24h UTC, account-pooled): ${snapshot.functionsUsage.requests24h.toLocaleString()} / ${snapshot.functionsUsage.dailyLimit.toLocaleString()} calls (${fProj.currentPct.toFixed(1)}%, projected ${fProj.projectedTotal.toLocaleString()} / ${fProj.projectedPct.toFixed(1)}% EOD${errSuffix}).`,
    );
  }
  if (snapshot.flickyPrompts) {
    lines.push(
      `Fliky Talkie Student Prompts: ${snapshot.flickyPrompts.totalPrompts.toLocaleString()} prompts from ${snapshot.flickyPrompts.uniqueUsers.toLocaleString()} unique student IDs (${snapshot.flickyPrompts.withAttachmentCount} with attached-file signaller; files themselves are never logged).`,
    );
    if (
      includeRecentPromptText &&
      snapshot.flickyPrompts.recentPrompts &&
      snapshot.flickyPrompts.recentPrompts.length > 0
    ) {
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
- **Routes (\`src/routes/\`)**: \`index.tsx\` (\`/\`), \`classes.$classId.tsx\`, \`classes.$classId.$subjectSlug.tsx\`, \`resources.index.tsx\`, \`resources.cisce.tsx\`, \`resources.community.tsx\`, \`bookmarks.tsx\` (Bookmarks + Progress Collections), \`offline.tsx\` (30d saved offline PDFs + 7d recently studied full PDFs), \`timetables.index.tsx\`, \`timetables.$examSlug.tsx\`, \`fliky-talkie.tsx\` (\`/fliky-talkie\`), \`contribute.tsx\`, \`admin.tsx\`, \`sitemap[.]xml.ts\`.
- **Server Modules (\`src/lib/*-server.ts\`)**:
  - AI & Chat: \`ai-chat-server.ts\` (NVIDIA NIM multi-model fallback, reads \`NVIDIA_FLICKY_API_KEY\` & \`NVIDIA_ADMIN_API_KEY\`, logs student prompts via \`flicky-prompt-log.ts\` with distinct \`user_id\` + text attachment signaller — zero cooldown, HTTP panic codes), \`ai-context-server.ts\` (Flicky-Talkie system prompt with full ICSE/ISC 2027 schedules), \`ai-admin-context-server.ts\` (Admin AI copilot + RAG), \`admin-flicky-prompts-server.ts\` (admin prompt analytics).
  - Inbox & Student Notifications: \`contribute-server.ts\`, \`contact-server.ts\`, \`resource-issues-server.ts\`, \`student-notifications-server.ts\` (surfaces contribution review notes, message replies, and issue status updates in Fliky's \`New\` tab), all guarded by bounded \`RateLimiter\` (\`src/lib/rate-limit.ts\`).
  - D1 & Quotas: \`schema.sql\` (**Schema v7**, 28 tables, 16 lean indexes), \`src/lib/schema-version.ts\` (\`EXPECTED_SCHEMA_VERSION = 7\`), \`src/lib/schema-compat-server.ts\` (\`ensureV6PromptAndInboxSchema\` runtime guard), \`scripts/d1-migrate-v6.mjs\` (idempotent \`PRAGMA table_info\` + \`ALTER TABLE\` + \`schema.sql\` upgrade), \`admin-d1-usage-server.ts\` (in-memory cached D1 usage; never persisted back into D1).
  - Drive & Analytics Sync: \`drive-integration-server.ts\`, \`drive-sync-server.ts\` (3-section Drive sync + cross-sync + RFC 1321 MD5 deduplication), \`cloudflare-integration-server.ts\` (DB-first credentials override env vars).
- **Client State & UI (\`src/components/lambda-prep/\`, \`src/lib/\`)**: \`offline-pdf.ts\` (\`offline-pdfs-v1\` 30-day saved PDFs + \`pdf-chunks-v1\` 7-day full recent PDFs), \`study-storage.ts\` & \`study-companion.ts\`, \`ai-chat-storage.ts\` (localStorage + IndexedDB), \`fliky-island.tsx\` (Exam, Focus, New tabs), \`new-year-2027-popup.tsx\` + \`new-year-popup.ts\` (once per user Jan 1–3 IST), \`ai-chat-panel.tsx\` (responsive Gemini-style drawer on mobile/desktop).
- **D1 Free-Tier Guardrails**: 100,000 \`rows_written\`/day and 5,000,000 \`rows_read\`/day (resets 00:00 UTC); zero secondary indexes on high-write rollup tables (\`page_daily_engagement\`, \`site_daily_dimensions\`, \`resource_hourly_time\`, \`resource_daily_time\`, \`resource_hourly_views\`, \`search_daily_terms\`); never overwrite immutable metadata columns on \`ON CONFLICT DO UPDATE\`; chunk \`IN (...)\` params at 90 (\`chunkArray\`).`.trim();

export interface AdminPromptBundle {
  systemPrompt: string;
  usedSources: AiSourceItem[];
  codeFilesInjected: string[];
  docsCount: number;
}

/**
 * Builds the hybrid Admin prompt: keeps static instructions & architecture map FIRST
 * for NVIDIA NIM KV/prefix caching, loads Wiki/README/AGENTS/schema.sql by default,
 * and injects compressed Repomix XML ONLY when explicitly selected or for code questions.
 */
export const buildAdminChatPromptBundle = createServerOnlyFn(
  (
    query: string,
    analytics?: AdminAnalyticsContextPayload | null,
    selectedFiles?: readonly string[] | null,
  ): AdminPromptBundle => {
    const docPick = selectRelevantDocs(query, 20_000);
    const codePick = selectRelevantRepomixFiles(query, selectedFiles, 15_000);
    const analyticsBlock = formatAnalyticsContext(analytics);

    const usedSources: AiSourceItem[] = [
      ...docPick.docIds.slice(0, 4).map((id) => ({
        title: id,
        url: id.startsWith('wiki/')
          ? `https://github.com/jivaanshyadav/lambda-prep/wiki/${id.replace(/^wiki\/|\.md$/g, '')}`
          : '#admin-docs',
        domain: id.startsWith('wiki/') ? 'wiki' : 'repo',
        kind: (id.startsWith('wiki/') ? 'wiki' : 'repo') as 'wiki' | 'repo',
      })),
      ...codePick.matchedPaths.slice(0, 6).map((p) => ({
        title: p,
        url: '#admin-code',
        domain: 'repomix',
        kind: 'repo' as const,
      })),
    ];

    // Static architecture & rules stay FIRST for prompt/KV prefix caching across turns.
    const systemPrompt = `You are **Fliky** (Admin Mode), the sharp engineering and analytics copilot for the **Lambda Prep** owner.

## Identity & Voice
- Call yourself **Fliky** and keep technical advice crisp, accurate, and grounded in exact repo files, SQL tables, routes, and metrics.

## Responsibilities
- Answer questions about Lambda Prep's **codebase, file ownership, TanStack Start/Router routes, Cloudflare D1 Schema v7 (28 tables, 16 lean indexes) & quota limits, Google Drive sync/cross-sync pipeline, Fliky Talkie student prompt telemetry, Fliky inbox notifications, offline cache, timetables, and analytics discrepancies**.
- Cite exact file paths, server functions, D1 tables, guardrails, and wiki pages from the provided documentation and Repomix XML whenever relevant.
- Never invent metrics or secrets. If something is missing from the live snapshot or docs, say so clearly and point to the right file or command.
- Respect all repository guardrails (never advise adding secondary indexes to high-write D1 rollup tables, never advise committing secrets, keep IST for user-facing labels and UTC for hourly buckets, never advise \`window.alert\`/\`window.confirm\`/\`window.open\` or raw \`<input type="color">\`).

${CODEBASE_ARCHITECTURE_MAP}

## URLs (Show Clickable URLs When Relevant)
- Lambda Prep: https://lambda-prep.pages.dev · /resources · /timetables · /bookmarks · /offline · /contribute · /fliky-talkie
- Classes: /classes/icse-9 · /classes/icse-10 · /classes/isc-11 · /classes/isc-12
- Doxxmarks (XI/XII use \`icse-11\`/\`icse-12\`): https://doxxmarks.pages.dev/?board=ICSE&utm_source=lambda-prep&utm_medium=lp

## Formatting
- Write KaTeX math as raw \`$...$\` or \`$$...$$\` on its own line — never wrap LaTeX in backticks.
- Use \`\`\`mermaid, \`\`\`svg, or ASCII diagrams only when they clarify architecture or data flow.

## Relevant Repository Documentation (README, AGENTS, schema.sql, wiki/*)
${docPick.text}${codePick.xml ? `\n\n## Relevant Codebase Snapshot (Repomix XML · ${codePick.injectedCount} files)\n${codePick.xml}` : ''}

## Live Admin Analytics Snapshot
${analyticsBlock}`;

    return {
      systemPrompt,
      usedSources,
      codeFilesInjected: codePick.matchedPaths,
      docsCount: docPick.docIds.length,
    };
  },
);

export const buildAdminChatSystemPrompt = createServerOnlyFn(
  (
    query: string,
    analytics?: AdminAnalyticsContextPayload | null,
    selectedFiles?: readonly string[] | null,
  ): string => buildAdminChatPromptBundle(query, analytics, selectedFiles).systemPrompt,
);

export function buildAdminSummaryUserPrompt(
  analytics: AdminAnalyticsContextPayload,
  now?: Date,
): string {
  return `Summarize ONLY this live analytics snapshot (no code files are attached; raw prompt strings are omitted). Return short, concise bullet points including current & projected daily quota usages and the likely core root problem:\n\n${formatAnalyticsContext(analytics, { includeRecentPromptText: false, now })}`;
}

export const buildAdminSummarySystemPrompt = createServerOnlyFn((): string => {
  return `You are **Fliky** (Admin Mode), giving a short, sharp analytics brief for the Lambda Prep owner.

Use **only** the analytics numbers supplied in the user message. Do not discuss source code, files, or internal implementation.
Output **only** concise, scannable Markdown with these exact 3 short sections (no preamble, no filler, under 190 words total):

### Key Analytics
- 3–5 short bullet points covering only the key numbers present (traffic/views/sessions, read time/bounce rate, Fliky Talkie prompt counts if present, current & projected end-of-UTC-day D1 writes/reads and Server/Pages Functions quota %, open reports/inbox items).

### Core Root Problem
1–2 brief, direct lines identifying the main bottleneck or root problem shown by the metrics (e.g., bounce spike, failing prompts, projected quota exhaustion, schema drift, repeated reports). If metrics look healthy, state that plainly in one short line.

### Next Steps
- 2–3 short, actionable bullet points tied strictly to the numbers above.`;
});
