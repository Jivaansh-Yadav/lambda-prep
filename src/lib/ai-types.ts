export type AiAttachmentKind = 'image' | 'pdf' | 'video' | 'text';

export interface AiAttachment {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  kind: AiAttachmentKind;
  /** Compact JPEG/PNG/WebP data URLs for visual inspection (images, PDF rendered pages, video keyframes). */
  imageDataUrls?: string[] | undefined;
  /** Extracted plain text from PDFs or text/code files. */
  extractedText?: string | undefined;
  /** Optional metadata summary (e.g. "PDF · 4 pages", "Video · 0:24 · 3 frames"). */
  metaLabel?: string | undefined;
}

export type AiRole = 'user' | 'assistant';

export interface AiSourceItem {
  title: string;
  url: string;
  domain: string;
  kind?: 'web' | 'library' | 'repo' | 'wiki' | undefined;
}

export interface AiStatusEventPayload {
  step: string;
  message: string;
}

export interface AiResponseMeta {
  httpStatus?: number | undefined;
  cached?: boolean | undefined;
  elapsedMs?: number | undefined;
  partial?: boolean | undefined;
  modelUsed?: string | undefined;
}

export interface AiMessage {
  id: string;
  role: AiRole;
  content: string;
  createdAt: string;
  attachments?: AiAttachment[] | undefined;
  sources?: AiSourceItem[] | undefined;
  /** Captured SSE status steps (e.g. searching, reading CISCE PDF) preserved across reloads. */
  statusLog?: AiStatusEventPayload[] | undefined;
  /** Compact delivery metadata (HTTP code, cache hit, duration) preserved across reloads. */
  responseMeta?: AiResponseMeta | undefined;
  /** True when the turn failed and can be retried. */
  isError?: boolean | undefined;
}

export interface AiConversation {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: AiMessage[];
}

export type AiChatScope = 'flicky' | 'admin';

export interface AdminAnalyticsContextPayload {
  rangeLabel: string;
  trackedHost?: string | null | undefined;
  traffic?: {
    totalPageLoads: number;
    totalVisits: number;
    totalBytes: number;
    avgDailyLoads: number;
    bounceRatePct?: number | null | undefined;
  } | null | undefined;
  engagement?: {
    sessions: number;
    pageViews: number;
    avgActiveSeconds: number;
    bounceRatePct: number | null;
  } | null | undefined;
  resourceStats?: {
    totalViews: number;
    totalStudyMs: number;
    trackedFiles: number;
    ratingsCount: number;
    commentsCount: number;
    sharesCount: number;
    topFiles: Array<{ name: string; classLabel: string; views: number; activeMs: number }>;
  } | null | undefined;
  d1Usage?: {
    rowsWritten24h: number;
    rowsWrittenLimit: number;
    rowsRead24h: number;
    rowsReadLimit: number;
  } | null | undefined;
  functionsUsage?: {
    requests24h: number;
    dailyLimit: number;
    errorRatePct?: number | null | undefined;
  } | null | undefined;
  ops?: {
    openIssuesCount: number;
    totalReportsCount: number;
    pendingContributionsCount: number;
    unreadMessagesCount: number;
    schemaVersionOk?: boolean | null | undefined;
    schemaDetail?: string | null | undefined;
    grandTotalFiles?: number | null | undefined;
    md5Percent?: number | null | undefined;
    md5Missing?: number | null | undefined;
    lastCrawlDelta?: number | null | undefined;
    repeatedReports?: Array<{ name: string; count: number }> | undefined;
  } | null | undefined;
  flickyPrompts?: {
    totalPrompts: number;
    uniqueUsers: number;
    withAttachmentCount: number;
    recentPrompts?: Array<{
      userId: string;
      hasAttachment: boolean;
      attachmentSignal: string | null;
      day: string;
      prompt: string;
    }> | undefined;
  } | null | undefined;
}

export interface AiChatResponse {
  ok: boolean;
  reply?: string | undefined;
  sources?: AiSourceItem[] | undefined;
  httpStatus?: number | undefined;
  cached?: boolean | undefined;
  elapsedMs?: number | undefined;
  modelUsed?: string | undefined;
  errorCode?: 'missing_key' | 'rate_limited' | 'unauthorized' | 'upstream' | 'invalid_input' | undefined;
  errorMessage?: string | undefined;
}

export interface AiStatusResponse {
  configured: boolean;
  docCount?: number | undefined;
  availableContextFiles?: string[] | undefined;
}
