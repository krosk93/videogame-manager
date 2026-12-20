import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import {
  games,
  libraryItems,
  openDatabase,
  seedCatalog,
  users,
  type LibraryItemRow,
} from "@vgm/db";
import {
  PriceCsvError,
  createPricingService,
  estimatePriceValueCents,
  mapConsoleToPlatform,
  normalizePriceTitle,
  parsePriceCents,
  parsePriceCsv,
  parsePriceDate,
} from "../src/pricing";
import { createSearchService } from "../src/search";

const NOW = "2026-12-20T12:00:00.000Z";

function setup() {
  const { db, sqlite } = openDatabase(":memory:");
  seedCatalog(db);
  const userId = randomUUID();
  const nowIso = "2026-12-20T10:00:00.000Z";
  db.insert(users)
    .values({
      id: userId,
      email: "pricing@example.com",
      name: "Pricing",
      passwordHash: "hash",
      shareSlug: null,
      libraryPublic: false,
      createdAt: nowIso,
    })
    .run();

  const addItem = (input: {
    gameName: string;
    platform: string;
    ownership?: "physical" | "digital";
    region?: string | null;
    condition?: string | null;
  }) => {
    const game = db.select().from(games).where(eq(games.name, input.gameName)).get();
    if (!game) throw new Error(`Game not found: ${input.gameName}`);
    const row: LibraryItemRow = {
      id: randomUUID(),
      userId,
      gameId: game.id,
      productId: null,
      platform: input.platform,
      ownership: input.ownership ?? "physical",
      status: "owned",
      region: input.region ?? null,
      condition: input.condition ?? null,
      notes: null,
      acquiredAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    db.insert(libraryItems).values(row).run();
    return { row, game };
  };

  const search = createSearchService({ db, sqlite });
  return { db, sqlite, search, userId, addItem };
}

describe("CSV price parsing helpers", () => {
  it("maps console slugs to canonical platforms and normalizes titles", () => {
    expect(mapConsoleToPlatform("super-nintendo")).toBe("Super Nintendo Entertainment System");
    expect(mapConsoleToPlatform("nes")).toBe("Nintendo Entertainment System");
    expect(mapConsoleToPlatform("nintendo-64")).toBe("Nintendo 64");
    expect(mapConsoleToPlatform("PlayStation 5")).toBe("PlayStation 5");
    expect(mapConsoleToPlatform("playstation-5")).toBe("PlayStation 5");
    expect(normalizePriceTitle("Fix-It Felix, Jr [Homebrew]")).toBe("fixitfelixjrhomebrew");
    expect(normalizePriceTitle("Pokémon & Co.")).toBe("pokemonandco");
  });

  it("parses prices, N/A values and D/M/Y dates", () => {
    expect(parsePriceCents("12.34")).toEqual({ ok: true, cents: 1234 });
    expect(parsePriceCents("1,234.56")).toEqual({ ok: true, cents: 123456 });
    expect(parsePriceCents("$40.06")).toEqual({ ok: true, cents: 4006 });
    expect(parsePriceCents("N/A")).toEqual({ ok: true, cents: null });
    expect(parsePriceCents("")).toEqual({ ok: true, cents: null });
    expect(parsePriceCents("abc")).toEqual({ ok: false });
    expect(parsePriceCents("-5")).toEqual({ ok: false });

    expect(parsePriceDate("14/04/2026")).toEqual({ ok: true, date: "2026-04-14" });
    expect(parsePriceDate("2026-04-14")).toEqual({ ok: true, date: "2026-04-14" });
    expect(parsePriceDate("N/A")).toEqual({ ok: true, date: null });
    expect(parsePriceDate("31/02/2026")).toEqual({ ok: false });
    expect(parsePriceDate("2026-13-01")).toEqual({ ok: false });
  });

  it("parses the full CSV format with quoted fields, N/A and per-row errors", () => {
    const csv = [
      "game,console,loose_val,complete_val,new_val,date(D/M/Y)",
      "Forspoken,PlayStation 5,5.50,7.41,10.46,14/04/2026",
      '"Fix-It Felix, Jr [Homebrew]",nes,40.06,N/A,25.00,14/04/2026',
      "Super Mario Bros.,super-nintendo,N/A,120.50,N/A,14/04/2026",
      "Broken,nes,abc,1,2,14/04/2026",
      "BadDate,nes,1,2,3,32/01/2026",
      "No Prices,nes,N/A,N/A,N/A,14/04/2026",
      ",nes,1,2,3,14/04/2026",
    ].join("\n");

    const parsed = parsePriceCsv(csv);
    expect(parsed.rows).toHaveLength(3);
    expect(parsed.errors).toHaveLength(3);
    expect(parsed.totalRows).toBe(7);

    expect(parsed.rows[0]).toMatchObject({
      title: "Forspoken",
      consoleSlug: "PlayStation 5",
      platform: "PlayStation 5",
      looseCents: 550,
      completeCents: 741,
      newCents: 1046,
      priceDate: "2026-04-14",
    });
    expect(parsed.rows[1]).toMatchObject({
      title: "Fix-It Felix, Jr [Homebrew]",
      titleKey: "fixitfelixjrhomebrew",
      platform: "Nintendo Entertainment System",
      looseCents: 4006,
      completeCents: null,
      newCents: 2500,
    });
    expect(parsed.rows[2]).toMatchObject({
      title: "Super Mario Bros.",
      titleKey: "supermariobros",
      platform: "Super Nintendo Entertainment System",
      looseCents: null,
      completeCents: 12050,
      newCents: null,
    });
  });

  it("rejects empty files and invalid headers", () => {
    expect(() => parsePriceCsv("")).toThrow(PriceCsvError);
    expect(() => parsePriceCsv("name,platform\nFoo,PS5")).toThrow(PriceCsvError);
  });
});

describe("estimatePriceValueCents", () => {
  const tiers = { looseCents: 1000, completeCents: 2000, newCents: 3000 };

  it("maps library condition labels to CSV tiers with fallbacks", () => {
    expect(estimatePriceValueCents(tiers, "Nou")).toBe(3000);
    expect(estimatePriceValueCents(tiers, "Com nou")).toBe(2000);
    expect(estimatePriceValueCents(tiers, "Molt bo")).toBe(2000);
    expect(estimatePriceValueCents(tiers, "Bo")).toBe(2000);
    expect(estimatePriceValueCents(tiers, "Acceptable")).toBe(1000);
    expect(estimatePriceValueCents(tiers, null)).toBe(2000);
    expect(
      estimatePriceValueCents(
        { looseCents: 900, completeCents: null, newCents: null },
        "Molt bo",
      ),
    ).toBe(900);
    expect(
      estimatePriceValueCents(
        { looseCents: null, completeCents: 1200, newCents: null },
        "Nou",
      ),
    ).toBe(1200);
    expect(
      estimatePriceValueCents({ looseCents: null, completeCents: null, newCents: null }, "Bo"),
    ).toBeNull();
  });
});

describe("CSV pricing service", () => {
  let context: ReturnType<typeof setup>;

  beforeEach(() => {
    context = setup();
  });

  afterEach(() => {
    context.sqlite.close();
  });

  it("reports valuation as not configured until prices are imported", () => {
    const service = createPricingService({ db: context.db, search: context.search, now: () => new Date(NOW) });
    expect(service.getValuationForUser(context.userId)).toMatchObject({
      configured: false,
      source: null,
      currency: "USD",
      totalCents: 0,
      totalPhysicalItems: 0,
      valuedItems: 0,
      unvaluedItems: 0,
      updatedAt: null,
    });
    expect(service.getSummary()).toMatchObject({
      count: 0,
      platforms: [],
      latestPriceDate: null,
      lastImport: null,
    });
  });

  it("imports CSV rows, upserts duplicates, and values only physical library items", () => {
    const importedAt = "2026-12-20T12:00:00.000Z";
    const service = createPricingService({ db: context.db, search: context.search, now: () => new Date(importedAt) });
    const csv = [
      "game,console,loose_val,complete_val,new_val,date(D/M/Y)",
      "Forspoken,PlayStation 5,5.50,7.41,10.46,14/04/2026",
      "Donkey Kong Country: Tropical Freeze,wii-u,50.00,120.50,N/A,14/04/2026",
      "Bad Row,nes,oops,1,2,14/04/2026",
    ].join("\n");

    const result = service.importCsv(csv, "game_prices.csv");
    expect(result).toMatchObject({
      importedRows: 2,
      skippedRows: 1,
      totalRows: 3,
    });
    expect(result.errors).toHaveLength(1);
    expect(result.summary).toMatchObject({
      count: 2,
      platforms: ["PlayStation 5", "Wii U"],
      latestPriceDate: "2026-04-14",
      lastImport: {
        filename: "game_prices.csv",
        totalRows: 3,
        importedRows: 2,
        skippedRows: 1,
        createdAt: importedAt,
      },
    });

    context.addItem({ gameName: "Forspoken", platform: "PlayStation 5", condition: "Molt bo" });
    context.addItem({ gameName: "Forspoken", platform: "PlayStation 5", condition: "Acceptable" });
    context.addItem({
      gameName: "Forspoken",
      platform: "PlayStation 5",
      ownership: "digital",
      condition: "Nou",
    });
    context.addItem({
      gameName: "Donkey Kong Country: Tropical Freeze",
      platform: "Wii U",
      condition: "Nou",
    });
    context.addItem({ gameName: "Gran Turismo", platform: "PlayStation", condition: "Bo" });

    expect(service.getValuationForUser(context.userId)).toEqual({
      configured: true,
      source: "csv",
      currency: "USD",
      totalCents: 741 + 550 + 12050,
      totalPhysicalItems: 4,
      valuedItems: 3,
      unvaluedItems: 1,
      updatedAt: "2026-04-14",
    });

    // Importing the same title/platform updates the row instead of duplicating it.
    const updated = service.importCsv(
      [
        "game,console,loose_val,complete_val,new_val,date(D/M/Y)",
        "Forspoken,PlayStation 5,5.50,8.00,10.46,15/04/2026",
      ].join("\n"),
      "update.csv",
    );
    expect(updated.summary.count).toBe(2);
    expect(updated.summary.latestPriceDate).toBe("2026-04-15");
    expect(service.getValuationForUser(context.userId)).toMatchObject({
      totalCents: 800 + 550 + 12050,
      updatedAt: "2026-04-15",
    });

    expect(service.clearPrices()).toMatchObject({
      count: 0,
      platforms: [],
      latestPriceDate: null,
      lastImport: null,
    });
    expect(service.getValuationForUser(context.userId)).toMatchObject({
      configured: false,
      totalCents: 0,
      valuedItems: 0,
      unvaluedItems: 4,
    });
  });
});
