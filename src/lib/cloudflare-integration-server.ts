// cloudflare-integration-server.ts
//
// Server-only Cloudflare Web Analytics (RUM) credentials reader for the
// admin "Deep analytics" panel. Reads the account ID + RUM API token +
// site tag from Cloudflare D1 (table: cloudflare_integration) rather than the
// server environment, mirroring the drive_integration/github_integration
// pattern in drive-integration-server.ts / github-integration-server.ts.

import { getDb } from "./db";

export type CloudflareIntegrationConfig = {
  accountId: string;
  rumApiToken: string;
};

const CF_CONFIG_TTL_MS = 5 * 60 * 1000;
let cfConfigCache: { value: CloudflareIntegrationConfig | null; expiresAt: number } | null = null;

/**
 * Reads the single-row Cloudflare integration config (account ID + RUM
 * API token + site tag) from D1. Returns null if the row doesn't exist
 * yet, or if the D1 `DB` binding isn't configured — callers should
 * treat that the same as "not configured".
 */
export async function getCloudflareIntegrationConfig(): Promise<CloudflareIntegrationConfig | null> {
  const now = Date.now();
  if (cfConfigCache && cfConfigCache.expiresAt > now) {
    return cfConfigCache.value;
  }
  const db = getDb();
  if (!db) return null;
  const row = await db
    .prepare("SELECT account_id, rum_api_token FROM cloudflare_integration WHERE id = 1 LIMIT 1")
    .first<{ account_id: string; rum_api_token: string }>();
  if (!row) {
    cfConfigCache = { value: null, expiresAt: now + CF_CONFIG_TTL_MS };
    return null;
  }
  const value = { accountId: row.account_id, rumApiToken: row.rum_api_token };
  cfConfigCache = { value, expiresAt: now + CF_CONFIG_TTL_MS };
  return value;
}

export function clearCloudflareIntegrationCache(): void {
  cfConfigCache = null;
}
