/**
 * Zero-dependency Web Crypto API (`RS256`) JWT signer and OAuth2 token
 * exchange for read-only Google Drive API v3 access on Cloudflare Workers.
 *
 * Uses `crypto.subtle` directly (no `jose`, `jsonwebtoken`, or Node `crypto`
 * imports) and requests the least-privilege `drive.readonly` scope strictly
 * for public PDF listing and streaming. Credentials come exclusively from D1
 * (`drive_integration`, row `id = 1`) on the server — never logged or exposed.
 */

export const DRIVE_READONLY_SCOPE = "https://www.googleapis.com/auth/drive.readonly";
export const GOOGLE_OAUTH_TOKEN_URL = "https://oauth2.googleapis.com/token";

export interface ReadOnlyServiceAccount {
  client_email: string;
  private_key: string;
  token_uri?: string | undefined;
}

export interface JwtAssertionOptions {
  scope?: string | undefined;
  nowSeconds?: number | undefined;
  lifetimeSeconds?: number | undefined;
}

export interface TokenExchangeOptions {
  scope?: string | undefined;
  nowMs?: number | undefined;
  fetchImpl?: typeof fetch | undefined;
}

interface CachedAccessToken {
  token: string;
  expiresAtMs: number;
}

const TOKEN_REFRESH_SKEW_MS = 30_000;
const DEFAULT_TOKEN_LIFETIME_SEC = 3600;
const MAX_TOKEN_LIFETIME_SEC = 3600;

// In-isolate token cache keyed by service account email + scope + token URI.
// Avoids burning the 10 ms Free-plan CPU budget re-signing RS256 on every request.
const readOnlyTokenCache = new Map<string, CachedAccessToken>();

/** Encodes raw bytes or a UTF-8 string into unpadded RFC 4648 base64url. */
export function base64UrlEncode(input: string | Uint8Array): string {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

/**
 * Parses a PEM-encoded PKCS#8 RSA private key (accepting either literal
 * newlines or JSON-escaped `\\n` sequences) into DER bytes for `crypto.subtle`.
 */
export function parsePkcs8Pem(pem: string): Uint8Array {
  const normalized = pem.replace(/\\n/g, "\n").trim();
  const body = normalized
    .replace(/-----BEGIN [A-Z0-9 ]+-----/g, "")
    .replace(/-----END [A-Z0-9 ]+-----/g, "")
    .replace(/\s+/g, "");

  if (!body) {
    throw new Error("Invalid service account private key: empty PEM body.");
  }

  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/** Imports a PKCS#8 RSA private key for RSASSA-PKCS1-v1_5 + SHA-256 signing. */
async function importRs256SigningKey(privateKeyPem: string): Promise<CryptoKey> {
  const derBytes = parsePkcs8Pem(privateKeyPem);
  return crypto.subtle.importKey(
    "pkcs8",
    derBytes.buffer as ArrayBuffer,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
}

/** Validates required fields of a Google Service Account credential object. */
export function isValidServiceAccount(
  value: unknown,
): value is ReadOnlyServiceAccount {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate["client_email"] === "string" &&
    candidate["client_email"].trim().length > 0 &&
    typeof candidate["private_key"] === "string" &&
    candidate["private_key"].includes("PRIVATE KEY")
  );
}

/** Resolves the OAuth2 token endpoint URL, restricting to HTTPS Google origins. */
function resolveTokenUrl(tokenUri?: string): string {
  if (!tokenUri) return GOOGLE_OAUTH_TOKEN_URL;
  try {
    const parsed = new URL(tokenUri);
    if (
      parsed.protocol === "https:" &&
      (parsed.hostname === "oauth2.googleapis.com" ||
        parsed.hostname === "www.googleapis.com" ||
        parsed.hostname === "accounts.google.com")
    ) {
      return parsed.toString();
    }
  } catch {
    // Fall back to Google's canonical token endpoint below.
  }
  return GOOGLE_OAUTH_TOKEN_URL;
}

/**
 * Creates a signed `RS256` JWT assertion formatted for Google's OAuth2
 * JWT-bearer grant (`urn:ietf:params:oauth:grant-type:jwt-bearer`).
 */
export async function createServiceAccountJwtAssertion(
  serviceAccount: ReadOnlyServiceAccount,
  options: JwtAssertionOptions = {},
): Promise<string> {
  if (!isValidServiceAccount(serviceAccount)) {
    throw new Error("Service account credentials are missing required fields.");
  }

  const scope = options.scope ?? DRIVE_READONLY_SCOPE;
  const nowSec = Math.floor(options.nowSeconds ?? Date.now() / 1000);
  const lifetime = Math.min(
    Math.max(Math.trunc(options.lifetimeSeconds ?? DEFAULT_TOKEN_LIFETIME_SEC), 60),
    MAX_TOKEN_LIFETIME_SEC,
  );
  const audience = resolveTokenUrl(serviceAccount.token_uri);

  const headerEncoded = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payloadEncoded = base64UrlEncode(
    JSON.stringify({
      iss: serviceAccount.client_email,
      scope,
      aud: audience,
      iat: nowSec,
      exp: nowSec + lifetime,
    }),
  );

  const signingInput = `${headerEncoded}.${payloadEncoded}`;
  const key = await importRs256SigningKey(serviceAccount.private_key);
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    new TextEncoder().encode(signingInput),
  );

  return `${signingInput}.${base64UrlEncode(new Uint8Array(signature))}`;
}

/**
 * Exchanges a service-account `RS256` assertion for a short-lived Google
 * OAuth2 access token (`drive.readonly` by default), cached in isolate memory
 * until shortly before expiry.
 */
export async function getReadOnlyDriveAccessToken(
  serviceAccount: ReadOnlyServiceAccount,
  options: TokenExchangeOptions = {},
): Promise<string> {
  if (!isValidServiceAccount(serviceAccount)) {
    throw new Error("Service account credentials are missing required fields.");
  }

  const scope = options.scope ?? DRIVE_READONLY_SCOPE;
  const tokenUrl = resolveTokenUrl(serviceAccount.token_uri);
  const cacheKey = `${serviceAccount.client_email}|${scope}|${tokenUrl}`;
  const nowMs = options.nowMs ?? Date.now();

  const cached = readOnlyTokenCache.get(cacheKey);
  if (cached && cached.expiresAtMs > nowMs + TOKEN_REFRESH_SKEW_MS) {
    return cached.token;
  }

  const assertion = await createServiceAccountJwtAssertion(serviceAccount, {
    scope,
    nowSeconds: Math.floor(nowMs / 1000),
  });

  const fetchImpl = options.fetchImpl ?? fetch;
  const response = await fetchImpl(tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });

  if (!response.ok) {
    throw new Error(`Google OAuth2 token exchange failed (HTTP ${response.status}).`);
  }

  const payload = (await response.json()) as { access_token?: unknown; expires_in?: unknown };
  if (typeof payload.access_token !== "string" || !payload.access_token) {
    throw new Error("Google OAuth2 token response omitted access_token.");
  }

  const expiresInSec =
    typeof payload.expires_in === "number" && Number.isFinite(payload.expires_in) && payload.expires_in > 0
      ? payload.expires_in
      : DEFAULT_TOKEN_LIFETIME_SEC;

  readOnlyTokenCache.set(cacheKey, {
    token: payload.access_token,
    expiresAtMs: nowMs + expiresInSec * 1000,
  });

  return payload.access_token;
}

/** Clears the in-isolate read-only access token cache (primarily for tests). */
export function clearReadOnlyTokenCache(): void {
  readOnlyTokenCache.clear();
}
