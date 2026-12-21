import { describe, expect, it } from "vitest";
import {
  filterLibraryItems,
  summarizeLibraryItems,
  type LibraryFilterItem,
} from "../src/libraryFilter";

const items: LibraryFilterItem[] = [
  {
    id: "1",
    platform: "PlayStation 5",
    ownership: "physical",
    region: "PAL ES",
    condition: "Molt bo",
    notes: "caixa original",
    game: { id: "g1", name: "Forspoken" },
    product: { title: "Forspoken Standard", gtin: "5021290092723" },
  },
  {
    id: "2",
    platform: "PS2",
    ownership: "physical",
    region: "PAL EU",
    condition: "Acceptable",
    notes: "sense manual",
    game: { id: "g2", name: "Juiced" },
    product: { title: "Juiced", gtin: "5030917245886" },
  },
  {
    id: "3",
    platform: "PlayStation 5",
    ownership: "digital",
    region: null,
    condition: null,
    notes: null,
    game: { id: "g1", name: "Forspoken" },
    product: null,
  },
];

describe("filterLibraryItems", () => {
  it("filters by canonical platform and ownership", () => {
    const ps5 = filterLibraryItems(items, { platform: "PlayStation 5" });
    expect(ps5.map((item) => item.id)).toEqual(["1", "3"]);
    expect(filterLibraryItems(items, { ownership: "digital" }).map((item) => item.id)).toEqual([
      "3",
    ]);
    expect(filterLibraryItems(items, { platform: "all", ownership: "physical" })).toHaveLength(
      2,
    );
  });

  it("searches title, product title, region, condition, notes, platform and GTIN", () => {
    expect(filterLibraryItems(items, { query: "forspoken standard" }).map((i) => i.id)).toEqual([
      "1",
    ]);
    expect(filterLibraryItems(items, { query: "juiced" }).map((i) => i.id)).toEqual(["2"]);
    expect(filterLibraryItems(items, { query: "pal es" }).map((i) => i.id)).toEqual(["1"]);
    expect(filterLibraryItems(items, { query: "Acceptable" }).map((i) => i.id)).toEqual(["2"]);
    expect(filterLibraryItems(items, { query: "caixa" }).map((i) => i.id)).toEqual(["1"]);
    expect(filterLibraryItems(items, { query: "5021290092723" }).map((i) => i.id)).toEqual([
      "1",
    ]);
  });

  it("combines query, platform and ownership filters", () => {
    expect(
      filterLibraryItems(items, {
        query: "forspoken",
        platform: "PlayStation 5",
        ownership: "digital",
      }).map((item) => item.id),
    ).toEqual(["3"]);
    expect(
      filterLibraryItems(items, {
        query: "forspoken",
        platform: "PlayStation 5",
        ownership: "physical",
      }).map((item) => item.id),
    ).toEqual(["1"]);
  });
});

describe("summarizeLibraryItems", () => {
  it("counts entries, unique titles, physical and digital items", () => {
    expect(summarizeLibraryItems(items)).toEqual({
      total: 3,
      games: 2,
      physical: 2,
      digital: 1,
    });
    expect(summarizeLibraryItems([])).toEqual({
      total: 0,
      games: 0,
      physical: 0,
      digital: 0,
    });
  });
});
