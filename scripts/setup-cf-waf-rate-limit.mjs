#!/usr/bin/env node
/**
 * Idempotently creates or updates the Cloudflare WAF Rate Limiting rule
 * protecting `POST /api/ai/flicky-stream` at the global edge.
 *
 * Usage:
 *   node scripts/setup-cf-waf-rate-limit.mjs --dry-run
 *   CLOUDFLARE_ZONE_ID=... CLOUDFLARE_API_TOKEN=... node scripts/setup-cf-waf-rate-limit.mjs
 *
 * Required API Token permission: Zone -> Zone WAF -> Edit
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const configPath = path.resolve(__dirname, '../cloudflare/waf-rate-limit-flicky-stream.json');
const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));

const isDryRun = process.argv.includes('--dry-run');
const zoneId = process.env.CLOUDFLARE_ZONE_ID?.trim();
const apiToken = process.env.CLOUDFLARE_API_TOKEN?.trim();

// Optional overrides (e.g. set period=60 on Cloudflare Pro/Business).
const periodOverride = Number(process.env.CF_WAF_PERIOD ?? '');
const maxReqOverride = Number(process.env.CF_WAF_REQUESTS_PER_PERIOD ?? '');
const timeoutOverride = Number(process.env.CF_WAF_MITIGATION_TIMEOUT ?? '');

const rulePayload = structuredClone(config.rule);
if (Number.isFinite(periodOverride) && periodOverride > 0) {
  rulePayload.ratelimit.period = Math.trunc(periodOverride);
}
if (Number.isFinite(maxReqOverride) && maxReqOverride > 0) {
  rulePayload.ratelimit.requests_per_period = Math.trunc(maxReqOverride);
}
if (Number.isFinite(timeoutOverride) && timeoutOverride > 0) {
  rulePayload.ratelimit.mitigation_timeout = Math.trunc(timeoutOverride);
}

if (isDryRun) {
  console.log('[dry-run] Cloudflare WAF http_ratelimit rule payload:');
  console.log(JSON.stringify(rulePayload, null, 2));
  process.exit(0);
}

if (!zoneId || !apiToken) {
  console.error(
    'Missing CLOUDFLARE_ZONE_ID or CLOUDFLARE_API_TOKEN. Run with --dry-run to preview the rule payload.',
  );
  process.exit(1);
}

const API_BASE = `https://api.cloudflare.com/client/v4/zones/${encodeURIComponent(zoneId)}/rulesets/phases/http_ratelimit/entrypoint`;
const headers = {
  authorization: `Bearer ${apiToken}`,
  'content-type': 'application/json',
};

async function run() {
  const getRes = await fetch(API_BASE, { headers });
  let existingRules = [];

  if (getRes.ok) {
    const getJson = await getRes.json();
    existingRules = Array.isArray(getJson?.result?.rules) ? getJson.result.rules : [];
  } else if (getRes.status !== 404) {
    const text = await getRes.text();
    throw new Error(`Failed reading existing http_ratelimit ruleset (HTTP ${getRes.status}): ${text}`);
  }

  const nextRules = existingRules.filter(
    (r) => r?.description !== rulePayload.description,
  );
  nextRules.push(rulePayload);

  const putRes = await fetch(API_BASE, {
    method: 'PUT',
    headers,
    body: JSON.stringify({
      name: 'default',
      kind: 'zone',
      phase: 'http_ratelimit',
      rules: nextRules,
    }),
  });

  const putJson = await putRes.json().catch(() => ({}));
  if (!putRes.ok || putJson.success === false) {
    throw new Error(
      `Failed updating Cloudflare WAF rate limit rule (HTTP ${putRes.status}): ${JSON.stringify(putJson.errors ?? putJson)}`,
    );
  }

  console.log(
    `✓ Cloudflare WAF rate limit rule active on /api/ai/flicky-stream (${rulePayload.ratelimit.requests_per_period} req / ${rulePayload.ratelimit.period}s, block ${rulePayload.ratelimit.mitigation_timeout}s).`,
  );
}

run().catch((err) => {
  console.error('[setup-cf-waf-rate-limit]', err instanceof Error ? err.message : err);
  process.exit(1);
});
