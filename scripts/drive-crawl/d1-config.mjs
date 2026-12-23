// Shared access to the Drive credentials the resource pipeline needs, read from
// Cloudflare D1 via its HTTP REST API.
//
// Zero npm dependencies so it can run before `npm install` and cannot drift
// with client SDK versions. The Drive service-account key lives in D1
// (`drive_integration.service_account_json`, id = 1) — the same single source
// of truth the running app reads at runtime.
//
// Required env vars:
//   - CLOUDFLARE_ACCOUNT_ID
//   - CLOUDFLARE_D1_API_TOKEN (or CLOUDFLARE_API_TOKEN)
// Optional env var:
//   - CLOUDFLARE_D1_DATABASE_ID (auto-read from wrangler.toml when omitted)
//
// Nothing here prints secret material.

import fs from "node:fs";
import path from "node:path";

const DRIVE_QUERY =
  "SELECT service_account_json AS key FROM drive_integration WHERE id = 1 LIMIT 1";

function readDatabaseIdFromWrangler() {
  try {
    const wranglerPath = path.resolve(process.cwd(), "wrangler.toml");
    if (!fs.existsSync(wranglerPath)) return "";
    const text = fs.readFileSync(wranglerPath, "utf8");
    const match = /^\s*database_id\s*=\s*"([^"]+)"/m.exec(text);
    return match ? match[1].trim() : "";
  } catch {
    return "";
  }
}

export function d1Credentials() {
  const accountId = (process.env.CLOUDFLARE_ACCOUNT_ID || "").trim();
  const apiToken = (
    process.env.CLOUDFLARE_D1_API_TOKEN ||
    process.env.CLOUDFLARE_API_TOKEN ||
    ""
  ).trim();
  const databaseId =
    (process.env.CLOUDFLARE_D1_DATABASE_ID || "").trim() || readDatabaseIdFromWrangler();

  return { accountId, apiToken, databaseId };
}

export function hasD1Config() {
  const { accountId, apiToken, databaseId } = d1Credentials();
  return Boolean(accountId && apiToken && databaseId);
}

/** POST one parameterised SQL query to Cloudflare D1's HTTP API. */
export async function d1Query(sql, params = []) {
  const { accountId, apiToken, databaseId } = d1Credentials();
  if (!accountId || !apiToken || !databaseId) {
    const missing = [];
    if (!accountId) missing.push("CLOUDFLARE_ACCOUNT_ID");
    if (!apiToken) missing.push("CLOUDFLARE_D1_API_TOKEN");
    if (!databaseId) missing.push("CLOUDFLARE_D1_DATABASE_ID");
    throw new Error(
      `Missing Cloudflare D1 config: ${missing.join(", ")}. ` +
        `Create a Cloudflare API token with Account -> D1 -> Read (or Edit) permission.`,
    );
  }

  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/d1/database/${encodeURIComponent(databaseId)}/query`;

  let response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ sql, params }),
      signal: AbortSignal.timeout(30_000),
    });
  } catch (err) {
    throw new Error(`Could not reach Cloudflare D1 API: ${err.message}`);
  }

  const text = await response.text();
  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new Error(
      `Cloudflare D1 API returned HTTP ${response.status} with non-JSON body: ${text.slice(0, 300)}`,
    );
  }

  if (!response.ok || payload.success === false) {
    const apiErrors = Array.isArray(payload.errors)
      ? payload.errors.map((e) => e.message || JSON.stringify(e)).join("; ")
      : text.slice(0, 300);
    const hint =
      response.status === 401 || response.status === 403
        ? " Check that CLOUDFLARE_D1_API_TOKEN is a fresh API token with Account -> D1 -> Read (or Edit) permission."
        : "";
    throw new Error(`Cloudflare D1 API returned HTTP ${response.status}: ${apiErrors}.${hint}`);
  }

  return payload.result?.[0]?.results ?? [];
}

/** The Drive service-account key object from D1's `drive_integration` table. */
export async function getDriveServiceAccountFromD1() {
  const rows = await d1Query(DRIVE_QUERY);
  const row = rows[0];
  if (!row) {
    throw new Error(
      "D1 table drive_integration has no row (id = 1). Save your Drive service-account JSON " +
        "and folder ID from the Admin Panel first.",
    );
  }
  const raw = row.key ?? row.service_account_json;
  if (!raw) throw new Error("drive_integration.service_account_json is empty in D1.");

  let key;
  try {
    key = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch {
    throw new Error("drive_integration.service_account_json in D1 is not valid JSON.");
  }
  if (!key || typeof key !== "object") {
    throw new Error("drive_integration.service_account_json in D1 did not yield a key object.");
  }
  const missing = ["client_email", "private_key"].filter((field) => !key[field]);
  if (missing.length) {
    throw new Error(
      `drive_integration.service_account_json is missing ${missing.join(", ")}. ` +
        `Expected the Google service-account key JSON.`,
    );
  }
  return key;
}
