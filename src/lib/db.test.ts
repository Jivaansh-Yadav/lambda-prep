import { describe, expect, it } from "vitest";
import {
  D1_IN_CHUNK_SIZE,
  chunkArray,
  daysAgoIST,
  getDb,
  isValidCacheRange,
  nowIso,
  parseJsonColumn,
  placeholders,
  runWithDbEnv,
  todayIST,
  type D1Database,
} from "./db";

function createFakeD1(): D1Database {
  return {
    prepare() {
      return {
        bind() {
          return this;
        },
        async first() {
          return null;
        },
        async all() {
          return { results: [], success: true, meta: {} };
        },
        async run() {
          return { results: [], success: true, meta: {} };
        },
      };
    },
    async batch() {
      return [];
    },
  };
}

describe("db helpers", () => {
  it("returns null when DB binding is absent or invalid", () => {
    expect(getDb()).toBeNull();
    expect(getDb({})).toBeNull();
    expect(getDb({ DB: null })).toBeNull();
    expect(getDb({ DB: {} as D1Database })).toBeNull();
  });

  it("returns explicit DB binding and request-scoped AsyncLocalStorage binding", () => {
    const explicitDb = createFakeD1();
    const scopedDb = createFakeD1();

    expect(getDb({ DB: explicitDb })).toBe(explicitDb);

    runWithDbEnv({ DB: scopedDb }, () => {
      expect(getDb()).toBe(scopedDb);
      // Explicit argument takes precedence over scoped env.
      expect(getDb({ DB: explicitDb })).toBe(explicitDb);
    });

    expect(getDb()).toBeNull();
  });

  it("formats IST dates accurately across UTC midnight rollover", () => {
    // 2026-12-22 18:29:59Z -> 2026-12-22 23:59:59 IST
    expect(todayIST(new Date("2026-12-22T18:29:59.000Z"))).toBe("2026-12-22");
    // 2026-12-22 18:30:00Z -> 2026-12-23 00:00:00 IST
    expect(todayIST(new Date("2026-12-22T18:30:00.000Z"))).toBe("2026-12-23");
    // 7 days before 2026-12-23 IST is 2026-12-16
    expect(daysAgoIST(7, new Date("2026-12-22T19:00:00.000Z"))).toBe("2026-12-16");
  });

  it("emits canonical ISO-8601 UTC timestamps", () => {
    expect(nowIso(new Date("2026-12-23T03:30:00.123Z"))).toBe("2026-12-23T03:30:00.123Z");
  });

  it("chunks arrays safely under D1's 100 bound-parameter limit", () => {
    expect(chunkArray([])).toEqual([]);
    const ids = Array.from({ length: 200 }, (_, i) => `f-${i}`);
    const chunks = chunkArray(ids);
    expect(chunks.length).toBe(Math.ceil(200 / D1_IN_CHUNK_SIZE));
    expect(chunks.every((c) => c.length <= D1_IN_CHUNK_SIZE)).toBe(true);
    expect(chunks.flat()).toEqual(ids);
    // Clamps requested sizes above D1_IN_CHUNK_SIZE
    expect(chunkArray(ids, 500).every((c) => c.length <= D1_IN_CHUNK_SIZE)).toBe(true);
  });

  it("builds SQL placeholders for IN clauses", () => {
    expect(placeholders(0)).toBe("");
    expect(placeholders(1)).toBe("?");
    expect(placeholders(3)).toBe("?, ?, ?");
  });

  it("parses JSON TEXT columns defensively", () => {
    expect(parseJsonColumn<{ ok: boolean }>('{"ok":true}')).toEqual({ ok: true });
    expect(parseJsonColumn<{ ok: boolean }>({ ok: true })).toEqual({ ok: true });
    expect(parseJsonColumn("")).toBeNull();
    expect(parseJsonColumn("not-json")).toBeNull();
    expect(parseJsonColumn(null)).toBeNull();
  });

  it("validates cache range keys matching admin-ranges.ts and the replaced Postgres CHECK", () => {
    expect(isValidCacheRange("24h")).toBe(true);
    expect(isValidCacheRange("7d")).toBe(true);
    expect(isValidCacheRange("14d")).toBe(true);
    expect(isValidCacheRange("30d")).toBe(true);
    expect(isValidCacheRange("all")).toBe(true);
    expect(isValidCacheRange("custom:2026-01-01:2026-01-31")).toBe(true);
    expect(isValidCacheRange("custom:2026-01-01:2026-01-31:day")).toBe(true);
    expect(isValidCacheRange("custom:2026-01-01:2026-01-31:hour")).toBe(true);
    expect(isValidCacheRange("custom:2026-01-01:2026-01-31:week")).toBe(false);
    expect(isValidCacheRange("custom:bad")).toBe(false);
    expect(isValidCacheRange("1d")).toBe(false);
    expect(isValidCacheRange("24h; DROP TABLE x")).toBe(false);
  });
});
