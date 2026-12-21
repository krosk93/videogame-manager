import { describe, expect, it } from "vitest";
import { computePlatformStats, coveragePercent } from "../src/platformStats";

describe("platformStats", () => {
  it("groups canonical platforms and counts distinct titles", () => {
    const stats = computePlatformStats(
      [
        { platform: "PlayStation 5", game: { id: "g1" } },
        { platform: "PS5", game: { id: "g2" } },
        { platform: "PlayStation 2", game: { id: "g3" } },
        { platform: "PlayStation 2", game: { id: "g3" } },
      ],
      { "PlayStation 5": 100, "PlayStation 2": 10 },
    );
    expect(stats).toEqual([
      {
        platform: "PlayStation 2",
        ownedTitles: 1,
        ownedItems: 2,
        totalTitles: 10,
      },
      {
        platform: "PlayStation 5",
        ownedTitles: 2,
        ownedItems: 2,
        totalTitles: 100,
      },
    ]);
    expect(coveragePercent(stats[0]!)).toBe(10);
    expect(coveragePercent(stats[1]!)).toBe(2);
  });

  it("handles missing LaunchBox totals and caps coverage at 100", () => {
    const stats = computePlatformStats(
      [{ platform: "PlayStation 2", game: { id: "g1" } }],
      { "PlayStation 2": 0 },
    );
    expect(stats[0]!.totalTitles).toBe(0);
    expect(coveragePercent(stats[0]!)).toBeNull();
    expect(coveragePercent({ ...stats[0]!, totalTitles: 1, ownedTitles: 4 })).toBe(100);
  });
});
