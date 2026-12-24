import { createServerFn } from '@tanstack/react-start';
import { getDb } from './db';
import { requirePasscode } from './admin-server';
import {
  EXPECTED_SCHEMA_TABLES,
  EXPECTED_SCHEMA_VERSION,
  type SchemaStatus,
} from './schema-version';

/** Checks D1's schema_version row and verifies required tables exist. */
export const getAdminSchemaStatus = createServerFn({ method: 'POST' }).handler(
  async (): Promise<SchemaStatus> => {
    await requirePasscode();

    const db = getDb();
    if (!db) {
      return {
        expectedVersion: EXPECTED_SCHEMA_VERSION,
        currentVersion: null,
        upToDate: true,
        missingTables: [],
        notes: null,
        appliedAt: null,
        reason: 'D1 binding is not configured in this environment.',
      };
    }

    const missingTables: string[] = [];
    try {
      const tableRes = await db
        .prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`)
        .all<{ name: string }>();
      const present = new Set(tableRes.results.map((r) => r.name));
      for (const name of EXPECTED_SCHEMA_TABLES) {
        if (!present.has(name)) missingTables.push(name);
      }
    } catch (err) {
      return {
        expectedVersion: EXPECTED_SCHEMA_VERSION,
        currentVersion: null,
        upToDate: false,
        missingTables: [],
        notes: null,
        appliedAt: null,
        reason: err instanceof Error ? err.message : String(err),
      };
    }

    let currentVersion: number | null = null;
    let notes: string | null = null;
    let appliedAt: string | null = null;

    if (!missingTables.includes('schema_version')) {
      try {
        const row = await db
          .prepare(`SELECT version, notes, applied_at FROM schema_version WHERE id = 1 LIMIT 1`)
          .first<{ version?: number; notes?: string | null; applied_at?: string | null }>();
        if (row && typeof row.version === 'number') {
          currentVersion = row.version;
          notes = row.notes ?? null;
          appliedAt = row.applied_at ?? null;
        }
      } catch {
        // Leave currentVersion null so the banner warns gently.
      }
    }

    const upToDate =
      missingTables.length === 0 &&
      currentVersion !== null &&
      currentVersion >= EXPECTED_SCHEMA_VERSION;

    return {
      expectedVersion: EXPECTED_SCHEMA_VERSION,
      currentVersion,
      upToDate,
      missingTables,
      notes,
      appliedAt,
    };
  },
);
