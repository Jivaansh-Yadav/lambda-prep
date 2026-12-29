/**
 * Pure, zero-dependency, streaming RFC 1321 MD5 hasher.
 * Browsers do not expose `crypto.subtle.digest("MD5")`, so this allows real
 * byte-for-byte MD5 verification of local files against Google Drive
 * `md5Checksum` metadata without loading huge PDFs into memory at once.
 */

const SHIFT_AMOUNTS = new Uint8Array([
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
]);

const K = new Uint32Array(64);
for (let i = 0; i < 64; i++) {
  K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0;
}

function rotl(x: number, n: number): number {
  return ((x << n) | (x >>> (32 - n))) >>> 0;
}

function toHexLE(word: number): string {
  let out = "";
  for (let i = 0; i < 4; i++) {
    out += ((word >>> (i * 8)) & 0xff).toString(16).padStart(2, "0");
  }
  return out;
}

/**
 * Incremental RFC 1321 MD5 hasher. Call `update()` with arbitrary byte chunks
 * and finish with `digestHex()` (returns lowercase 32-char hex string).
 */
export class Md5Hasher {
  private a = 0x67452301;
  private b = 0xefcdab89;
  private c = 0x98badcfe;
  private d = 0x10325476;
  private readonly buffer = new Uint8Array(64);
  private bufferLen = 0;
  private totalBytes = 0;
  private finalized = false;

  update(chunk: Uint8Array): this {
    if (this.finalized) {
      throw new Error("Cannot update MD5 hasher after digestHex().");
    }
    let offset = 0;
    const len = chunk.byteLength;
    this.totalBytes += len;

    if (this.bufferLen > 0) {
      const space = 64 - this.bufferLen;
      const take = Math.min(space, len);
      this.buffer.set(chunk.subarray(0, take), this.bufferLen);
      this.bufferLen += take;
      offset += take;
      if (this.bufferLen === 64) {
        this.processBlock(this.buffer, 0);
        this.bufferLen = 0;
      }
    }

    while (offset + 64 <= len) {
      this.processBlock(chunk, offset);
      offset += 64;
    }

    if (offset < len) {
      const rem = len - offset;
      this.buffer.set(chunk.subarray(offset), 0);
      this.bufferLen = rem;
    }

    return this;
  }

  digestHex(): string {
    if (!this.finalized) {
      this.finalized = true;
      const bitLen = this.totalBytes * 8;
      const lowBits = bitLen >>> 0;
      const highBits = Math.floor(bitLen / 0x100000000) >>> 0;

      // Append 0x80 byte, zero-pad to 56 mod 64, then append 64-bit LE bit length.
      const padLen = this.bufferLen < 56 ? 56 - this.bufferLen : 120 - this.bufferLen;
      const tail = new Uint8Array(padLen + 8);
      tail[0] = 0x80;
      const view = new DataView(tail.buffer);
      view.setUint32(padLen, lowBits, true);
      view.setUint32(padLen + 4, highBits, true);

      let offset = 0;
      if (this.bufferLen > 0) {
        const take = 64 - this.bufferLen;
        this.buffer.set(tail.subarray(0, take), this.bufferLen);
        this.processBlock(this.buffer, 0);
        offset = take;
        this.bufferLen = 0;
      }
      while (offset + 64 <= tail.byteLength) {
        this.processBlock(tail, offset);
        offset += 64;
      }
    }

    return toHexLE(this.a) + toHexLE(this.b) + toHexLE(this.c) + toHexLE(this.d);
  }

  private processBlock(data: Uint8Array, offset: number): void {
    const M = new Uint32Array(16);
    for (let i = 0; i < 16; i++) {
      const p = offset + i * 4;
      M[i] =
        (data[p]! |
          (data[p + 1]! << 8) |
          (data[p + 2]! << 16) |
          (data[p + 3]! << 24)) >>>
        0;
    }

    let A = this.a;
    let B = this.b;
    let C = this.c;
    let D = this.d;

    for (let i = 0; i < 64; i++) {
      let F = 0;
      let g = 0;
      if (i < 16) {
        F = ((B & C) | (~B & D)) >>> 0;
        g = i;
      } else if (i < 32) {
        F = ((D & B) | (~D & C)) >>> 0;
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        F = (B ^ C ^ D) >>> 0;
        g = (3 * i + 5) % 16;
      } else {
        F = (C ^ (B | ~D)) >>> 0;
        g = (7 * i) % 16;
      }
      const sum = (A + F + K[i]! + M[g]!) >>> 0;
      A = D;
      D = C;
      C = B;
      B = (B + rotl(sum, SHIFT_AMOUNTS[i]!)) >>> 0;
    }

    this.a = (this.a + A) >>> 0;
    this.b = (this.b + B) >>> 0;
    this.c = (this.c + C) >>> 0;
    this.d = (this.d + D) >>> 0;
  }
}

/** Computes lowercase 32-char hex MD5 digest for a byte array. */
export function computeMd5Hex(data: Uint8Array): string {
  return new Md5Hasher().update(data).digestHex();
}

async function readBlobChunk(slice: Blob): Promise<ArrayBuffer> {
  if (typeof slice.arrayBuffer === "function") {
    return slice.arrayBuffer();
  }
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error ?? new Error("Could not read file chunk."));
    reader.readAsArrayBuffer(slice);
  });
}

/** Computes lowercase 32-char hex MD5 digest for a `Blob`/`File` in bounded memory chunks. */
export async function computeBlobMd5Hex(
  blob: Blob,
  options?: { signal?: AbortSignal | undefined; chunkSize?: number | undefined },
): Promise<string> {
  const chunkSize = Math.max(64 * 1024, options?.chunkSize ?? 1024 * 1024);
  const hasher = new Md5Hasher();
  let lastYieldMs = Date.now();
  for (let offset = 0; offset < blob.size; offset += chunkSize) {
    if (options?.signal?.aborted) {
      throw new DOMException("MD5 verification cancelled", "AbortError");
    }
    const slice = blob.slice(offset, Math.min(offset + chunkSize, blob.size));
    const buf = new Uint8Array(await readBlobChunk(slice));
    hasher.update(buf);
    if (Date.now() - lastYieldMs >= 16) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      lastYieldMs = Date.now();
    }
  }
  return hasher.digestHex();
}
