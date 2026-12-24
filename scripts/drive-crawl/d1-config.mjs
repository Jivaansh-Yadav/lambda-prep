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

const ACCOUNT_ID_RE = /^[0-9a-f]{32}$/i;
const DATABASE_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function describeFormatIssue(name, value, expected) {
  const hints = [];
  if (/^["'].*["']$/.test(value)) hints.push("remove surrounding quotes");
  if (/^https?:\/\//i.test(value)) hints.push("paste only the ID, not the full URL");
  if (/\s/.test(value)) hints.push("remove spaces/newlines inside the value");
  hints.push(`got length ${value.length}, expected ${expected}`);
  return `${name} format is invalid (${hints.join("; ")}).`;
}

async function diagnose404(accountId, apiToken, databaseId) {
  const listUrl = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/d1/database`;
  try {
    const res = await fetch(listUrl, {
      method: "GET",
      headers: { Authorization: `Bearer ${apiToken}` },
      signal: AbortSignal.timeout(15_000),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || body?.success === false) {
      const msg = Array.isArray(body?.errors)
        ? body.errors.map((e) => e.message || JSON.stringify(e)).join("; ")
        : `HTTP ${res.status}`;
      return (
        ` Listing D1 databases for this account also failed (${msg}). ` +
        `Verify that CLOUDFLARE_ACCOUNT_ID matches your Cloudflare account (32-char hex from the dashboard URL/sidebar, not a Zone ID or RUM site tag) ` +
        `and that CLOUDFLARE_D1_API_TOKEN has Account -> D1 -> Read permission scoped to that account.`
      );
    }
    const dbs = Array.isArray(body?.result) ? body.result : [];
    if (dbs.length === 0) {
      return ` No D1 databases exist in this Cloudflare account. Check CLOUDFLARE_ACCOUNT_ID.`;
    }
    const summary = dbs
      .map((db) => `${db.name || "unnamed"} (${db.uuid || db.id || "no-id"})`)
      .join(", ");
    return (
      ` Database ID ${databaseId} was not found in this account. ` +
      `Databases visible to this token: ${summary}. ` +
      `Update wrangler.toml database_id or the CLOUDFLARE_D1_DATABASE_ID secret to match.`
    );
  } catch {
    return "";
  }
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

  if (!ACCOUNT_ID_RE.test(accountId)) {
    throw new Error(
      describeFormatIssue("CLOUDFLARE_ACCOUNT_ID", accountId, "32 hexadecimal characters"),
    );
  }
  if (!DATABASE_ID_RE.test(databaseId)) {
    throw new Error(
      describeFormatIssue("CLOUDFLARE_D1_DATABASE_ID", databaseId, "a UUID (xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx)"),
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
    let hint = "";
    if (response.status === 401 || response.status === 403) {
      hint = " Check that CLOUDFLARE_D1_API_TOKEN is a fresh API token with Account -> D1 -> Read (or Edit) permission.";
    } else if (response.status === 404) {
      hint = await diagnose404(accountId, apiToken, databaseId);
    }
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
