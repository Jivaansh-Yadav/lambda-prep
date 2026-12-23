#!/usr/bin/env node
// Writes scripts/drive-crawl/service-account.json for the Drive crawl.
//
// The service-account key is not a repository secret of its own: it lives in
// Cloudflare D1 (`drive_integration.service_account_json`, id = 1), which is
// where the running app reads it from too. Keeping one copy means a rotated key
// cannot leave the crawl authenticating with a stale one — the failure mode
// that looks like "Permission denied on the service".
//
// Credential sources, in order:
//   1. CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_D1_API_TOKEN (+ optional
//      CLOUDFLARE_D1_DATABASE_ID, auto-read from wrangler.toml) -> query D1.
//   2. DATABASE_URL (or NEON_DATABASE_URL) -> legacy Neon fallback.
//   3. SERVICE_ACCOUNT -> raw key JSON fallback for a runner with no DB access.
//
// Usage:
//   CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_D1_API_TOKEN=... node scripts/drive-crawl/fetch-credentials.mjs
//   SERVICE_ACCOUNT="$(cat key.json)" node scripts/drive-crawl/fetch-credentials.mjs
//
// Never prints key material; prints only the client_email it will crawl as.

import fs from "node:fs";
import path from "node:path";

import { getDriveServiceAccountFromD1, hasD1Config } from "./d1-config.mjs";
import { databaseUrl, getDriveServiceAccount } from "./neon-config.mjs";

const OUT = path.resolve(process.cwd(), "scripts/drive-crawl/service-account.json");

function fail(message) {
  console.error(`❌ ${message}`);
  process.exit(1);
}

function validate(key, source) {
  if (!key || typeof key !== "object") fail(`${source} did not yield a key object.`);
  const missing = ["client_email", "private_key"].filter((field) => !key[field]);
  if (missing.length) {
    fail(`${source} is missing ${missing.join(", ")}. Expected the service-account key JSON.`);
  }
  return key;
}

async function main() {
  const connectionString = databaseUrl();
  const inlineKey = process.env.SERVICE_ACCOUNT || "";

  let key;
  let source;
  if (hasD1Config()) {
    key = validate(await getDriveServiceAccountFromD1(), "Cloudflare D1 drive_integration");
    source = "Cloudflare D1 drive_integration";
  } else if (connectionString) {
    key = await getDriveServiceAccount();
    source = "Neon drive_integration (legacy)";
  } else if (inlineKey.trim()) {
    let parsed;
    try {
      parsed = JSON.parse(inlineKey);
    } catch {
      fail("SERVICE_ACCOUNT is set but is not valid JSON.");
    }
    key = validate(parsed, "SERVICE_ACCOUNT");
    source = "SERVICE_ACCOUNT env";
  } else {
    fail(
      "No credentials. Set CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_D1_API_TOKEN " +
        "(preferred — reads from D1's drive_integration row), or SERVICE_ACCOUNT with the raw key JSON.",
    );
  }

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(key), { mode: 0o600 });
  console.log(`Crawling as ${key.client_email} (credentials from ${source})`);
}

main().catch((err) => fail(err.message));
