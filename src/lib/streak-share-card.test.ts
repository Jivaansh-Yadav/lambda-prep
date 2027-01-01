import { describe, expect, it } from 'vitest';
import {
  buildApngFromRgbaFrames,
  buildStreakShareText,
  buildStreakSocialShareLinks,
} from './streak-share-card';
import { STREAK_RANKS, getFirePhysics } from './study-companion';

function readChunks(bytes: Uint8Array): Array<{ type: string; data: Uint8Array }> {
  const chunks: Array<{ type: string; data: Uint8Array }> = [];
  let pos = 8; // skip 8-byte PNG signature
  while (pos + 12 <= bytes.length) {
    const len =
      ((bytes[pos]! << 24) | (bytes[pos + 1]! << 16) | (bytes[pos + 2]! << 8) | bytes[pos + 3]!) >>> 0;
    const type = String.fromCharCode(
      bytes[pos + 4]!,
      bytes[pos + 5]!,
      bytes[pos + 6]!,
      bytes[pos + 7]!,
    );
    const data = bytes.subarray(pos + 8, pos + 8 + len);
    chunks.push({ type, data });
    pos += 12 + len;
  }
  return chunks;
}

describe('streak-share-card APNG encoder & share helpers', () => {
  it('builds a spec-valid looping multi-frame APNG with acTL, fcTL, IDAT, fdAT, and IEND', async () => {
    const width = 4;
    const height = 4;
    const frame0 = new Uint8Array(width * height * 4).fill(255);
    const frame1 = new Uint8Array(width * height * 4).fill(120);
    const frame2 = new Uint8Array(width * height * 4).fill(40);

    const apng = await buildApngFromRgbaFrames([frame0, frame1, frame2], width, height, 95);

    // PNG signature check
    expect(Array.from(apng.subarray(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);

    const chunks = readChunks(apng);
    const types = chunks.map((c) => c.type);
    expect(types[0]).toBe('IHDR');
    expect(types[1]).toBe('acTL');
    expect(types.filter((t) => t === 'fcTL')).toHaveLength(3);
    expect(types.filter((t) => t === 'IDAT')).toHaveLength(1);
    expect(types.filter((t) => t === 'fdAT')).toHaveLength(2);
    expect(types[types.length - 1]).toBe('IEND');

    const actl = chunks.find((c) => c.type === 'acTL')!.data;
    const numFrames = ((actl[0]! << 24) | (actl[1]! << 16) | (actl[2]! << 8) | actl[3]!) >>> 0;
    const numPlays = ((actl[4]! << 24) | (actl[5]! << 16) | (actl[6]! << 8) | actl[7]!) >>> 0;
    expect(numFrames).toBe(3);
    expect(numPlays).toBe(0); // infinite loop
  });

  it('formats share caption and platform links cleanly using Student alias', () => {
    const text = buildStreakShareText({
      displayName: 'Student 4210',
      streak: 9,
      bestStreak: 14,
      activeDays: 21,
      leaderboardRank: 2,
      totalRanked: 48,
      rank: STREAK_RANKS[2]!,
      fire: getFirePhysics(9),
      unlockedBadges: 4,
      totalBadges: 6,
      origin: 'https://lambda-prep.pages.dev',
    });

    expect(text).toContain('9 Days');
    expect(text).toContain('Rank #2 of 48 (Student 4210)');
    expect(text).toContain('Best: 14d');

    const links = buildStreakSocialShareLinks(text, 'https://lambda-prep.pages.dev');
    expect(links.whatsapp).toContain('https://wa.me/?text=');
    expect(links.twitter).toContain('https://twitter.com/intent/tweet?text=');
    expect(links.telegram).toContain('https://t.me/share/url?');
    expect(links.reddit).toContain('https://www.reddit.com/submit?');
  });
});
