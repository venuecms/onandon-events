import { describe, expect, it } from "vitest";
import { computeReplayCursorMs } from "./jetstream";

const DAY = 24 * 60 * 60 * 1000;
const NOW = 1_700_000_000_000;

describe("computeReplayCursorMs", () => {
  it("starts historyDays back on a cold start", () => {
    expect(computeReplayCursorMs(null, NOW, 7, 30)).toBe(NOW - 7 * DAY);
  });

  it("resumes from the stored cursor when it is recent", () => {
    const stored = NOW - 2 * DAY;
    expect(computeReplayCursorMs(stored, NOW, 7, 30)).toBe(stored);
  });

  it("caps a stale stored cursor at maxLookbackDays so backfill stays reachable", () => {
    const stored = NOW - 200 * DAY;
    expect(computeReplayCursorMs(stored, NOW, 7, 30)).toBe(NOW - 30 * DAY);
  });

  it("caps a cold start when historyDays exceeds maxLookbackDays", () => {
    expect(computeReplayCursorMs(null, NOW, 180, 30)).toBe(NOW - 30 * DAY);
  });

  it("never returns a cursor in the future", () => {
    expect(computeReplayCursorMs(NOW + 5 * DAY, NOW, 7, 30)).toBe(NOW);
  });
});
