// Single source of truth for the expected Cloudflare D1 schema version.
// Bump this whenever a new migration/table is added to `schema.sql`.
export const EXPECTED_SCHEMA_VERSION = 7;

export const EXPECTED_SCHEMA_TABLES = [
  'site_daily_stats',
  'page_daily_engagement',
  'site_daily_dimensions',
  'search_daily_terms',
  'site_hourly_stats',
  'resource_issues',
  'resource_bookmarks',
  'bookmark_daily_stats',
  'flicky_student_prompts',
  'student_streaks',
  'schema_version',
] as const;

export type SchemaStatus = {
  expectedVersion: number;
  currentVersion: number | null;
  upToDate: boolean;
  missingTables: string[];
  notes: string | null;
  appliedAt: string | null;
  reason?: string;
};
