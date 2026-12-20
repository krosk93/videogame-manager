import { describe, expect, it } from "vitest";
import { parsePriceCents } from "../src/pricechartingScraper";

describe("PriceCharting scraper helpers", () => {
  it("parses PriceCharting dollar/cent strings into cents", () => {
    expect(parsePriceCents("$8.98")).toBe(898);
    expect(parsePriceCents("$1,234.56")).toBe(123456);
    expect(parsePriceCents("$0.50")).toBe(50);
    expect(parsePriceCents("$5")).toBe(500);
  });

  it("ignores empty, N/A or zero prices", () => {
    expect(parsePriceCents("")).toBeNull();
    expect(parsePriceCents("N/A")).toBeNull();
    expect(parsePriceCents("-")).toBeNull();
    expect(parsePriceCents("$0.00")).toBeNull();
  });
});
