import type { FirePhysicsInfo, StreakRank } from './study-companion';

const PNG_SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    c = CRC32_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let s1 = 1;
  let s2 = 0;
  const MOD = 65521;
  for (let i = 0; i < bytes.length; i += 1) {
    s1 = (s1 + bytes[i]!) % MOD;
    s2 = (s2 + s1) % MOD;
  }
  return ((s2 << 16) | s1) >>> 0;
}

function writeU32BE(buf: Uint8Array, offset: number, val: number) {
  buf[offset] = (val >>> 24) & 0xff;
  buf[offset + 1] = (val >>> 16) & 0xff;
  buf[offset + 2] = (val >>> 8) & 0xff;
  buf[offset + 3] = val & 0xff;
}

function writeU16BE(buf: Uint8Array, offset: number, val: number) {
  buf[offset] = (val >>> 8) & 0xff;
  buf[offset + 1] = val & 0xff;
}

function makeChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  writeU32BE(out, 0, data.length);
  for (let i = 0; i < 4; i += 1) {
    out[4 + i] = type.charCodeAt(i);
  }
  out.set(data, 8);
  const crc = crc32(out.subarray(4, 8 + data.length));
  writeU32BE(out, 8 + data.length, crc);
  return out;
}

/** Builds standard PNG scanline rows (`filter=0` + RGBA pixels) from raw RGBA buffer. */
function buildRawScanlines(rgba: Uint8Array, width: number, height: number): Uint8Array {
  const stride = width * 4;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter type 0 (None)
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), rowStart + 1);
  }
  return raw;
}

/** Zlib-compresses scanlines using Web CompressionStream when available, else stored DEFLATE blocks. */
async function compressZlib(raw: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream !== 'undefined') {
    try {
      const cs = new CompressionStream('deflate');
      const writer = cs.writable.getWriter();
      const copy = new Uint8Array(raw.byteLength);
      copy.set(raw);
      void writer.write(copy).then(() => writer.close());
      const buf = await new Response(cs.readable).arrayBuffer();
      const compressed = new Uint8Array(buf);
      if (compressed.length > 6 && compressed[0] === 0x78) {
        return compressed;
      }
    } catch {
      // Fallback to stored zlib blocks
    }
  }

  // RFC 1950 zlib container with stored (uncompressed) DEFLATE blocks
  const MAX_BLOCK = 65535;
  const blocks = Math.max(1, Math.ceil(raw.length / MAX_BLOCK));
  const out = new Uint8Array(2 + raw.length + blocks * 5 + 4);
  out[0] = 0x78;
  out[1] = 0x01;
  let pos = 2;
  let offset = 0;
  for (let b = 0; b < blocks; b += 1) {
    const len = Math.min(MAX_BLOCK, raw.length - offset);
    const isFinal = b === blocks - 1 ? 1 : 0;
    out[pos] = isFinal;
    out[pos + 1] = len & 0xff;
    out[pos + 2] = (len >>> 8) & 0xff;
    const nlen = ~len & 0xffff;
    out[pos + 3] = nlen & 0xff;
    out[pos + 4] = (nlen >>> 8) & 0xff;
    pos += 5;
    out.set(raw.subarray(offset, offset + len), pos);
    pos += len;
    offset += len;
  }
  writeU32BE(out, pos, adler32(raw));
  return out;
}

/**
 * Encodes an array of equal-size RGBA Uint8Arrays into a looping binary APNG (`image/png`).
 * Works both in headless/Node test environments and in Chromium/Firefox/Safari browsers.
 */
export async function buildApngFromRgbaFrames(
  frames: readonly Uint8Array[],
  width: number,
  height: number,
  delayMs = 95,
): Promise<Uint8Array> {
  if (frames.length === 0) {
    throw new Error('Cannot encode APNG with 0 frames');
  }
  const chunks: Uint8Array[] = [PNG_SIGNATURE];

  const ihdr = new Uint8Array(13);
  writeU32BE(ihdr, 0, width);
  writeU32BE(ihdr, 4, height);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace
  chunks.push(makeChunk('IHDR', ihdr));

  if (frames.length > 1) {
    const actl = new Uint8Array(8);
    writeU32BE(actl, 0, frames.length);
    writeU32BE(actl, 4, 0); // infinite loop
    chunks.push(makeChunk('acTL', actl));
  }

  let seq = 0;
  for (let idx = 0; idx < frames.length; idx += 1) {
    const raw = buildRawScanlines(frames[idx]!, width, height);
    const zlibData = await compressZlib(raw);

    if (frames.length > 1) {
      const fctl = new Uint8Array(26);
      writeU32BE(fctl, 0, seq++);
      writeU32BE(fctl, 4, width);
      writeU32BE(fctl, 8, height);
      writeU32BE(fctl, 12, 0);
      writeU32BE(fctl, 16, 0);
      writeU16BE(fctl, 20, Math.max(10, Math.round(delayMs)));
      writeU16BE(fctl, 22, 1000);
      fctl[24] = 0; // dispose_op = NONE
      fctl[25] = 0; // blend_op = SOURCE
      chunks.push(makeChunk('fcTL', fctl));
    }

    if (idx === 0) {
      chunks.push(makeChunk('IDAT', zlibData));
    } else {
      const fdat = new Uint8Array(4 + zlibData.length);
      writeU32BE(fdat, 0, seq++);
      fdat.set(zlibData, 4);
      chunks.push(makeChunk('fdAT', fdat));
    }
  }

  chunks.push(makeChunk('IEND', new Uint8Array(0)));

  const totalBytes = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(totalBytes);
  let cursor = 0;
  for (const c of chunks) {
    out.set(c, cursor);
    cursor += c.length;
  }
  return out;
}

export interface StreakShareCardPayload {
  displayName: string;
  streak: number;
  bestStreak: number;
  activeDays: number;
  leaderboardRank: number | null;
  totalRanked: number;
  rank: StreakRank;
  fire: FirePhysicsInfo;
  unlockedBadges: number;
  totalBadges: number;
  origin: string;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.closePath();
}

/**
 * Renders an animated multi-frame APNG Blob showcasing the student's streak,
 * fire physics temperature, leaderboard rank ("#N of Total"), and anonymous Student ID.
 */
export async function generateStreakShareApng(payload: StreakShareCardPayload): Promise<Blob> {
  const width = 620;
  const height = 350;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('2D canvas context unavailable');
  }

  const totalFrames = 10;
  const frames: Uint8Array[] = [];

  for (let frameIdx = 0; frameIdx < totalFrames; frameIdx += 1) {
    const t = frameIdx / totalFrames; // 0 .. <1
    const angle = t * Math.PI * 2;
    const pulse = 0.5 + 0.5 * Math.sin(angle);

    ctx.clearRect(0, 0, width, height);

    // Background obsidian gradient card
    const bg = ctx.createLinearGradient(0, 0, width, height);
    bg.addColorStop(0, '#0b1020');
    bg.addColorStop(0.55, '#111936');
    bg.addColorStop(1, '#18102b');
    drawRoundedRectPath(ctx, 0, 0, width, height, 26);
    ctx.fillStyle = bg;
    ctx.fill();

    // Animated flame aurora glow behind right flame emblem
    const orbX = 485 + Math.sin(angle) * 8;
    const orbY = 148 + Math.cos(angle) * 6;
    const orb = ctx.createRadialGradient(orbX, orbY, 12, orbX, orbY, 155 + pulse * 18);
    orb.addColorStop(0, payload.fire.glowHex);
    orb.addColorStop(0.45, 'rgba(99, 102, 241, 0.24)');
    orb.addColorStop(1, 'rgba(15, 23, 42, 0)');
    ctx.fillStyle = orb;
    ctx.fillRect(0, 0, width, height);

    // Subtle sweeping diagonal sheen across the card
    const sweepPos = -0.3 + t * 1.6;
    const sheen = ctx.createLinearGradient(
      sweepPos * width - 120,
      0,
      sweepPos * width + 120,
      height,
    );
    sheen.addColorStop(0, 'rgba(255,255,255,0)');
    sheen.addColorStop(0.5, 'rgba(255,255,255,0.065)');
    sheen.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = sheen;
    ctx.fillRect(0, 0, width, height);

    // Crisp outer glass border
    drawRoundedRectPath(ctx, 1.5, 1.5, width - 3, height - 3, 25);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Top row: `lambda.` wordmark + Anonymous Student badge & Rank badge
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 22px system-ui, -apple-system, BlinkMacSystemFont, sans-serif';
    const brandWidth = ctx.measureText('lambda.').width;
    ctx.fillText('lambda.', 32, 46);

    ctx.fillStyle = 'rgba(226, 232, 240, 0.65)';
    ctx.font = '600 12px system-ui, -apple-system, sans-serif';
    ctx.fillText('STUDY STREAK & RANK', 32 + Math.ceil(brandWidth) + 18, 45);

    const rankText =
      payload.leaderboardRank !== null
        ? `Rank #${payload.leaderboardRank} / ${Math.max(1, payload.totalRanked)}`
        : payload.displayName;
    ctx.font = '700 13px system-ui, -apple-system, sans-serif';
    const badgeW = Math.max(122, ctx.measureText(rankText).width + 26);
    drawRoundedRectPath(ctx, width - badgeW - 30, 24, badgeW, 30, 15);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.fill();
    ctx.strokeStyle = payload.fire.colorHex;
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.fillStyle = '#f8fafc';
    ctx.textAlign = 'center';
    ctx.fillText(rankText, width - badgeW / 2 - 30, 44);
    ctx.textAlign = 'left';

    // Student label pill + flame tier label
    ctx.fillStyle = payload.fire.coreHex;
    ctx.font = '700 13px system-ui, -apple-system, sans-serif';
    const cardRankPart = payload.leaderboardRank !== null ? `Rank #${payload.leaderboardRank}  •  ` : '';
    ctx.fillText(`${payload.displayName} (You)  •  ${cardRankPart}${payload.rank.label}`, 32, 86);

    // Hero Streak headline
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 54px system-ui, -apple-system, sans-serif';
    ctx.fillText(`${payload.streak} ${payload.streak === 1 ? 'Day' : 'Days'}`, 32, 150);

    ctx.fillStyle = 'rgba(226, 232, 240, 0.85)';
    ctx.font = '600 16px system-ui, -apple-system, sans-serif';
    ctx.fillText(
      `${payload.fire.tempC}°C ${payload.fire.label}  •  ${payload.rank.pun}`,
      32,
      180,
    );

    // 3 Glass metric pills on bottom left
    const tiles = [
      { label: 'BEST STREAK', value: `${payload.bestStreak}d` },
      { label: 'ACTIVE DAYS', value: `${payload.activeDays}` },
      { label: 'BADGES', value: `${payload.unlockedBadges}/${payload.totalBadges}` },
    ];
    let tileX = 32;
    const tileY = 212;
    for (const tile of tiles) {
      drawRoundedRectPath(ctx, tileX, tileY, 114, 68, 14);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = 'rgba(148, 163, 184, 0.92)';
      ctx.font = '700 10px system-ui, -apple-system, sans-serif';
      ctx.fillText(tile.label, tileX + 12, tileY + 23);

      ctx.fillStyle = '#ffffff';
      ctx.font = '800 22px system-ui, -apple-system, sans-serif';
      ctx.fillText(tile.value, tileX + 12, tileY + 52);
      tileX += 124;
    }

    // Footer domain note
    ctx.fillStyle = 'rgba(148, 163, 184, 0.78)';
    ctx.font = '600 12px system-ui, -apple-system, sans-serif';
    const domain = payload.origin.replace(/^https?:\/\//, '');
    ctx.fillText(`${domain}  •  ICSE & ISC Study Hub`, 32, 318);

    // Animated Vector Flame on the right
    const flameCx = 496;
    const flameCy = 188;
    const sway = Math.sin(angle) * 6;
    const scaleY = 0.95 + pulse * 0.09;

    ctx.save();
    ctx.translate(flameCx, flameCy);
    ctx.scale(1, scaleY);

    // Outer flame silhouette
    ctx.beginPath();
    ctx.moveTo(0, 62);
    ctx.bezierCurveTo(-56, 56, -62, -4, -18, -42);
    ctx.bezierCurveTo(-8, -54, 4 + sway * 0.6, -72, 2 + sway, -88);
    ctx.bezierCurveTo(28 + sway * 0.5, -52, 58, -14, 52, 28);
    ctx.bezierCurveTo(48, 52, 24, 62, 0, 62);
    ctx.closePath();
    const flameGrad = ctx.createLinearGradient(0, -88, 0, 62);
    flameGrad.addColorStop(0, payload.fire.coreHex);
    flameGrad.addColorStop(0.45, payload.fire.colorHex);
    flameGrad.addColorStop(1, '#ea580c');
    ctx.fillStyle = flameGrad;
    ctx.fill();

    // Inner white-hot flame tongue
    ctx.beginPath();
    ctx.moveTo(0, 56);
    ctx.bezierCurveTo(-26, 52, -26, 16, 0, -24);
    ctx.bezierCurveTo(14 + sway * 0.4, 2, 26, 36, 0, 56);
    ctx.closePath();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.82)';
    ctx.fill();
    ctx.restore();

    // Floating sparks orbiting / rising across frames
    for (let s = 0; s < 5; s += 1) {
      const phase = (t + s * 0.2) % 1;
      const sx = 456 + Math.sin((phase + s) * Math.PI * 2) * 34 + s * 10;
      const sy = 212 - phase * 145;
      const alpha = (1 - phase) * 0.85;
      ctx.beginPath();
      ctx.arc(sx, sy, 2.2 + (1 - phase) * 1.6, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255, 255, 255, ${alpha.toFixed(3)})`;
      ctx.fill();
    }

    const imageData = ctx.getImageData(0, 0, width, height);
    frames.push(new Uint8Array(imageData.data));
  }

  const apngBytes = await buildApngFromRgbaFrames(frames, width, height, 95);
  const ownedBuffer = new Uint8Array(apngBytes).buffer;
  return new Blob([ownedBuffer], { type: 'image/png' });
}

export function buildStreakShareText(payload: StreakShareCardPayload): string {
  const rankPart =
    payload.leaderboardRank !== null
      ? `Rank #${payload.leaderboardRank} of ${Math.max(1, payload.totalRanked)} (${payload.displayName})`
      : payload.displayName;
  return [
    `Lambda Prep Study Streak: ${payload.streak} ${payload.streak === 1 ? 'Day' : 'Days'}`,
    `${rankPart} • Best: ${payload.bestStreak}d • ${payload.fire.tempC}°C ${payload.fire.label}`,
    `${payload.rank.label} — ${payload.unlockedBadges}/${payload.totalBadges} badges unlocked. ${payload.origin}`,
  ].join('\n');
}

export function buildStreakSocialShareLinks(shareText: string, origin: string) {
  const encodedText = encodeURIComponent(shareText);
  const encodedUrl = encodeURIComponent(origin);
  return {
    whatsapp: `https://wa.me/?text=${encodedText}`,
    twitter: `https://twitter.com/intent/tweet?text=${encodedText}`,
    telegram: `https://t.me/share/url?url=${encodedUrl}&text=${encodedText}`,
    reddit: `https://www.reddit.com/submit?url=${encodedUrl}&title=${encodeURIComponent('My Lambda Prep Study Streak & Leaderboard Rank')}`,
  };
}

/**
 * Copies BOTH the animated PNG card and share caption text to the clipboard when supported,
 * falling back cleanly to text-only clipboard copy if browser image clipboard isn't permitted.
 */
export async function copyStreakShareToClipboard(
  apngBlob: Blob | null,
  shareText: string,
): Promise<'both' | 'text' | 'failed'> {
  if (typeof navigator === 'undefined' || !navigator.clipboard) return 'failed';
  try {
    if (apngBlob && typeof ClipboardItem !== 'undefined' && navigator.clipboard.write) {
      const item = new ClipboardItem({
        'image/png': apngBlob,
        'text/plain': new Blob([shareText], { type: 'text/plain' }),
      });
      await navigator.clipboard.write([item]);
      return 'both';
    }
  } catch {
    // Fall through to text copy
  }
  try {
    await navigator.clipboard.writeText(shareText);
    return 'text';
  } catch {
    return 'failed';
  }
}
