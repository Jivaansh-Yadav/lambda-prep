import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DRIVE_READONLY_SCOPE,
  GOOGLE_OAUTH_TOKEN_URL,
  base64UrlEncode,
  clearReadOnlyTokenCache,
  createServiceAccountJwtAssertion,
  getReadOnlyDriveAccessToken,
  isValidServiceAccount,
} from "./drive-webcrypto-auth";

async function generateTestKeyPairPem(): Promise<{ privatePem: string; publicKey: CryptoKey }> {
  const keyPair = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", keyPair.privateKey));
  let binary = "";
  for (let i = 0; i < pkcs8.length; i++) binary += String.fromCharCode(pkcs8[i]!);
  const b64 = btoa(binary);
  const lines = b64.match(/.{1,64}/g) ?? [];
  const privatePem = `-----BEGIN PRIVATE KEY-----\n${lines.join("\n")}\n-----END PRIVATE KEY-----\n`;
  return { privatePem, publicKey: keyPair.publicKey };
}

function decodeBase64Url(segment: string): Uint8Array {
  const padded = segment.replace(/-/g, "+").replace(/_/g, "/").padEnd(
    Math.ceil(segment.length / 4) * 4,
    "=",
  );
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

describe("drive-webcrypto-auth", () => {
  beforeEach(() => {
    clearReadOnlyTokenCache();
  });

  it("base64url-encodes strings and bytes without padding", () => {
    expect(base64UrlEncode("hello?")).toBe("aGVsbG8_");
    expect(base64UrlEncode(new Uint8Array([0xfb, 0xff, 0xfe]))).toBe("-__-");
  });

  it("validates service account shapes strictly", () => {
    expect(isValidServiceAccount(null)).toBe(false);
    expect(isValidServiceAccount({ client_email: "a@b.iam" })).toBe(false);
    expect(
      isValidServiceAccount({
        client_email: "reader@proj.iam.gserviceaccount.com",
        private_key: "-----BEGIN PRIVATE KEY-----\nABC\n-----END PRIVATE KEY-----",
      }),
    ).toBe(true);
  });

  it("signs a cryptographically valid RS256 JWT assertion with drive.readonly scope", async () => {
    const { privatePem, publicKey } = await generateTestKeyPairPem();
    const escapedPem = privatePem.replace(/\n/g, "\\n");
    const assertion = await createServiceAccountJwtAssertion(
      {
        client_email: "reader@proj.iam.gserviceaccount.com",
        private_key: escapedPem,
      },
      { nowSeconds: 1_700_000_000 },
    );

    const parts = assertion.split(".");
    expect(parts).toHaveLength(3);

    const header = JSON.parse(new TextDecoder().decode(decodeBase64Url(parts[0]!)));
    const payload = JSON.parse(new TextDecoder().decode(decodeBase64Url(parts[1]!)));
    expect(header).toEqual({ alg: "RS256", typ: "JWT" });
    expect(payload).toEqual({
      iss: "reader@proj.iam.gserviceaccount.com",
      scope: DRIVE_READONLY_SCOPE,
      aud: GOOGLE_OAUTH_TOKEN_URL,
      iat: 1_700_000_000,
      exp: 1_700_003_600,
    });

    const verified = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      publicKey,
      decodeBase64Url(parts[2]!).buffer as ArrayBuffer,
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
    );
    expect(verified).toBe(true);
  });

  it("caches exchanged access tokens per isolate and refreshes before expiry skew", async () => {
    const { privatePem } = await generateTestKeyPairPem();
    const sa = {
      client_email: "reader@proj.iam.gserviceaccount.com",
      private_key: privatePem,
    };

    let callCount = 0;
    const fakeFetch = vi.fn(async () => {
      callCount += 1;
      return new Response(
        JSON.stringify({ access_token: `tok-${callCount}`, expires_in: 3600 }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    const t0 = 1_700_000_000_000;
    expect(await getReadOnlyDriveAccessToken(sa, { nowMs: t0, fetchImpl: fakeFetch })).toBe("tok-1");
    expect(await getReadOnlyDriveAccessToken(sa, { nowMs: t0 + 10_000, fetchImpl: fakeFetch })).toBe("tok-1");
    expect(fakeFetch).toHaveBeenCalledTimes(1);

    // Within 30s refresh skew boundary: must mint a fresh token.
    expect(
      await getReadOnlyDriveAccessToken(sa, {
        nowMs: t0 + 3_571_000,
        fetchImpl: fakeFetch,
      }),
    ).toBe("tok-2");
    expect(fakeFetch).toHaveBeenCalledTimes(2);
  });
});
