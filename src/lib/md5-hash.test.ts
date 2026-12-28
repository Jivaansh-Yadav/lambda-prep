import { describe, expect, it } from "vitest";
import { Md5Hasher, computeBlobMd5Hex, computeMd5Hex } from "./md5-hash";

const encoder = new TextEncoder();

describe("md5-hash (RFC 1321)", () => {
  it("matches official RFC 1321 test vectors", () => {
    const vectors: Array<[string, string]> = [
      ["", "d41d8cd98f00b204e9800998ecf8427e"],
      ["a", "0cc175b9c0f1b6a831c399e269772661"],
      ["abc", "900150983cd24fb0d6963f7d28e17f72"],
      ["message digest", "f96b697d7cb7938d525a2f31aaf161d0"],
      ["abcdefghijklmnopqrstuvwxyz", "c3fcd3d76192e4007dfb496cca67e13b"],
      [
        "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789",
        "d174ab98d277d9f5a5611c2c9f419d9f",
      ],
      [
        "12345678901234567890123456789012345678901234567890123456789012345678901234567890",
        "57edf4a22be3c955ac49da2e2107b67a",
      ],
    ];
    for (const [input, expected] of vectors) {
      expect(computeMd5Hex(encoder.encode(input))).toBe(expected);
    }
  });

  it("produces identical digests when fed incrementally across 64-byte boundaries", () => {
    const full = "Lambda Prep PDF checksum test ".repeat(17);
    const bytes = encoder.encode(full);
    const expected = computeMd5Hex(bytes);

    const hasher = new Md5Hasher();
    for (let i = 0; i < bytes.byteLength; i += 13) {
      hasher.update(bytes.subarray(i, Math.min(i + 13, bytes.byteLength)));
    }
    expect(hasher.digestHex()).toBe(expected);
  });

  it("hashes Blob inputs in chunks", async () => {
    const text = "chunked blob md5 verification ".repeat(500);
    const blob = new Blob([text], { type: "text/plain" });
    const expected = computeMd5Hex(encoder.encode(text));
    const got = await computeBlobMd5Hex(blob, { chunkSize: 64 * 1024 });
    expect(got).toBe(expected);
  });
});
