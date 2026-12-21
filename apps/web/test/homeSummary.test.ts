import { describe, expect, it } from "vitest";
import { summarizeHome } from "../src/homeSummary";

describe("summarizeHome", () => {
  it("returns an empty summary for a new collection", () => {
    expect(summarizeHome([], [])).toEqual({
      totalItems: 0,
      uniqueTitles: 0,
      physical: 0,
      digital: 0,
      wishlistCount: 0,
      wishlistPreview: [],
    });
  });

  it("summarizes entries, unique titles, formats and wishlist preview", () => {
    const items = [
      { id: "l1", ownership: "physical" as const, game: { id: "g1", name: "Forspoken" } },
      { id: "l2", ownership: "physical" as const, game: { id: "g2", name: "Juiced" } },
      { id: "l3", ownership: "digital" as const, game: { id: "g1", name: "Forspoken" } },
    ];
    const wishlist = [
      { id: "w1", platform: "PlayStation 5", game: { id: "g9", name: "Tekken 8" } },
      { id: "w2", platform: "PlayStation 2", game: { id: "g8", name: "Gran Turismo" } },
      { id: "w3", platform: "PlayStation 5", game: { id: "g7", name: "Zelda" } },
      { id: "w4", platform: "PlayStation 5", game: { id: "g6", name: "Extra" } },
    ];
    const summary = summarizeHome(items, wishlist, 3);
    expect(summary.totalItems).toBe(3);
    expect(summary.uniqueTitles).toBe(2);
    expect(summary.physical).toBe(2);
    expect(summary.digital).toBe(1);
    expect(summary.wishlistCount).toBe(4);
    expect(summary.wishlistPreview).toEqual([
      { id: "w1", name: "Tekken 8", platform: "PlayStation 5" },
      { id: "w2", name: "Gran Turismo", platform: "PlayStation 2" },
      { id: "w3", name: "Zelda", platform: "PlayStation 5" },
    ]);
  });
});
