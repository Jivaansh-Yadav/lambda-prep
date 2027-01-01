import { describe, expect, it } from "vitest";
import {
  CRAWL_INTERVAL_HOURS,
  evaluateCrawlSchedule,
  isActualCrawlJobName,
} from "../../scripts/drive-crawl/check-crawl-schedule.mjs";

describe("drive-crawl 5-day schedule gate", () => {
  const baseMs = Date.parse("2027-01-01T03:23:00.000Z");

  it("recognizes new and legacy crawl job names while ignoring gate-only jobs", () => {
    expect(isActualCrawlJobName("Drive Crawl & MD5 Scan")).toBe(true);
    expect(isActualCrawlJobName("crawl")).toBe(true);
    expect(isActualCrawlJobName("update-resources")).toBe(true);
    expect(isActualCrawlJobName("Schedule Gate")).toBe(false);
    expect(isActualCrawlJobName("Build Datasets")).toBe(false);
    expect(isActualCrawlJobName("Verify & Commit")).toBe(false);
  });

  it("runs immediately when no prior crawl exists", () => {
    const res = evaluateCrawlSchedule({
      eventName: "schedule",
      lastCrawlAt: null,
      nowMs: baseMs,
    });
    expect(res.shouldRun).toBe(true);
    expect(res.elapsedHours).toBeNull();
  });

  it("skips scheduled runs before 5 days have elapsed from the last crawl", () => {
    const twoDaysAgo = new Date(baseMs - 48 * 3_600_000).toISOString();
    const res = evaluateCrawlSchedule({
      eventName: "schedule",
      lastCrawlAt: twoDaysAgo,
      lastCrawlRunNumber: 42,
      nowMs: baseMs,
    });
    expect(res.shouldRun).toBe(false);
    expect(res.elapsedHours).toBe(48);
    expect(res.remainingHours).toBe(72);
    expect(res.nextDueAt).toBe(new Date(baseMs + 72 * 3_600_000).toISOString());
  });

  it("runs on schedule once 5 days (minus 1h jitter tolerance) have elapsed", () => {
    const almostFiveDaysAgo = new Date(baseMs - (CRAWL_INTERVAL_HOURS - 0.5) * 3_600_000).toISOString();
    const res = evaluateCrawlSchedule({
      eventName: "schedule",
      lastCrawlAt: almostFiveDaysAgo,
      nowMs: baseMs,
    });
    expect(res.shouldRun).toBe(true);
  });

  it("always allows manual workflow_dispatch runs regardless of interval", () => {
    const oneHourAgo = new Date(baseMs - 3_600_000).toISOString();
    const res = evaluateCrawlSchedule({
      eventName: "workflow_dispatch",
      lastCrawlAt: oneHourAgo,
      nowMs: baseMs,
    });
    expect(res.shouldRun).toBe(true);
    expect(res.reason).toContain("Manual trigger");
  });
});
