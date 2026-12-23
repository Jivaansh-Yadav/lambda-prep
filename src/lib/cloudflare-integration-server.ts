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

/**
 * Reads the single-row Cloudflare integration config (account ID + RUM
 * API token + site tag) from D1. Returns null if the row doesn't exist
 * yet, or if the D1 `DB` binding isn't configured — callers should
 * treat that the same as "not configured".
 */
export async function getCloudflareIntegrationConfig(): Promise<CloudflareIntegrationConfig | null> {
  const db = getDb();
  if (!db) return null;
  const row = await db
    .prepare("SELECT account_id, rum_api_token FROM cloudflare_integration WHERE id = 1 LIMIT 1")
    .first<{ account_id: string; rum_api_token: string }>();
  if (!row) return null;
  return { accountId: row.account_id, rumApiToken: row.rum_api_token };
}
