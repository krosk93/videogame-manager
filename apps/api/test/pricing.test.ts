import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import {
  games,
  libraryItems,
  openDatabase,
  products,
  seedCatalog,
  users,
  type LibraryItemRow,
} from "@vgm/db";
import {
  emptyQuotesSnapshot,
  priceQuoteKey,
  writeQuotesSnapshot,
  type QuotesSnapshot,
} from "@vgm/price-store";
import {
  createPricingService,
  estimateQuoteValueCents,
} from "../src/pricing";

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
    productCode?: string;
  }) => {
    const game = db.select().from(games).where(eq(games.name, input.gameName)).get();
    if (!game) throw new Error(`Game not found: ${input.gameName}`);
    const product = input.productCode
      ? db.select().from(products).where(eq(products.code, input.productCode)).get()
      : undefined;
    const id = randomUUID();
    const row: LibraryItemRow = {
      id,
      userId,
      gameId: game.id,
      productId: product?.id ?? null,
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

  return { db, sqlite, userId, addItem };
}

function quoteSnapshot(
  quote: Partial<QuotesSnapshot["quotes"][string]> & { gameId: string; platform: string; regionKey: string },
  overrides: Partial<QuotesSnapshot> = {},
): QuotesSnapshot {
  const base = emptyQuotesSnapshot(true, "pricecharting", NOW);
  const { gameId, platform, regionKey, ...quoteOverrides } = quote;
  const key = priceQuoteKey(gameId, platform, regionKey);
  base.quotes[key] = {
    status: "matched",
    productId: "4654019",
    productName: "Forspoken",
    consoleName: "PAL Playstation 5",
    loosePriceCents: 1200,
    cibPriceCents: 2500,
    newPriceCents: 5000,
    currency: "USD",
    fetchedAt: NOW,
    expiresAt: "2026-12-27T12:00:00.000Z",
    updatedAt: NOW,
    ...quoteOverrides,
    gameId,
    platform,
    regionKey,
  };
  return { ...base, ...overrides };
}

describe("estimateQuoteValueCents", () => {
  const base = {
    status: "matched" as const,
    loosePriceCents: 1000,
    cibPriceCents: 2000,
    newPriceCents: 3000,
  };

  it("maps our condition labels to PriceCharting tiers with fallbacks", () => {
    expect(estimateQuoteValueCents(base, "Nou")).toBe(3000);
    expect(estimateQuoteValueCents(base, "Com nou")).toBe(2000);
    expect(estimateQuoteValueCents(base, "Molt bo")).toBe(2000);
    expect(estimateQuoteValueCents(base, "Bo")).toBe(2000);
    expect(estimateQuoteValueCents(base, "Acceptable")).toBe(1000);
    expect(estimateQuoteValueCents(base, null)).toBe(2000);
    expect(
      estimateQuoteValueCents(
        { status: "matched", loosePriceCents: 900, cibPriceCents: null, newPriceCents: null },
        "Molt bo",
      ),
    ).toBe(900);
    expect(
      estimateQuoteValueCents(
        { status: "not_found", loosePriceCents: null, cibPriceCents: null, newPriceCents: null },
        "Molt bo",
      ),
    ).toBeNull();
  });
});

describe("read-only pricing service (shared scraper snapshot)", () => {
  let dir: string;
  let quotesFile: string;
  let context: ReturnType<typeof setup>;

  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), "vgm-pricing-"));
    quotesFile = path.join(dir, "quotes.json");
    context = setup();
  });

  afterEach(() => {
    context.sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("reports disabled valuation when the shared snapshot is missing or not configured", () => {
    const service = createPricingService({ db: context.db, quotesFile });
    expect(service.getValuationForUser(context.userId)).toMatchObject({
      configured: false,
      totalCents: 0,
      totalPhysicalItems: 0,
      pendingItems: 0,
    });

    const { row } = context.addItem({ gameName: "Forspoken", platform: "PlayStation 5" });
    expect(row.region).toBeNull();
    writeQuotesSnapshot(quotesFile, emptyQuotesSnapshot(false, null, NOW));
    expect(service.getValuationForUser(context.userId)).toMatchObject({
      configured: false,
      totalPhysicalItems: 1,
      valuedItems: 0,
      unvaluedItems: 1,
      pendingItems: 0,
    });
  });

  it("computes valuations from shared quotes, counting duplicates and expired/missing items as pending", () => {
    const first = context.addItem({
      gameName: "Forspoken",
      platform: "PlayStation 5",
      region: "PAL ES",
      condition: "Molt bo",
    });
    const second = context.addItem({
      gameName: "Forspoken",
      platform: "PlayStation 5",
      region: "PAL ES",
      condition: "Nou",
    });
    context.addItem({
      gameName: "Forspoken",
      platform: "PlayStation 5",
      ownership: "digital",
      condition: "Nou",
    });
    writeQuotesSnapshot(
      quotesFile,
      quoteSnapshot({
        gameId: first.game.id,
        platform: "PlayStation 5",
        regionKey: "PAL",
      }),
    );

    const service = createPricingService({
      db: context.db,
      quotesFile,
      now: () => new Date(NOW),
    });
    expect(service.getValuationForUser(context.userId)).toMatchObject({
      configured: true,
      source: "pricecharting",
      currency: "USD",
      totalCents: 2500 + 5000,
      totalPhysicalItems: 2,
      valuedItems: 2,
      unvaluedItems: 0,
      pendingItems: 0,
      updatedAt: NOW,
    });
    expect(second.game.id).toBe(first.game.id);

    // Expired quote stays valued but asks for refresh; not-found quote is unvalued.
    writeQuotesSnapshot(
      quotesFile,
      quoteSnapshot(
        {
          gameId: first.game.id,
          platform: "PlayStation 5",
          regionKey: "PAL",
          expiresAt: "2026-12-19T12:00:00.000Z",
        },
        { updatedAt: "2026-12-19T12:00:00.000Z" },
      ),
    );
    expect(service.getValuationForUser(context.userId)).toMatchObject({
      totalCents: 7500,
      valuedItems: 2,
      pendingItems: 2,
    });

    writeQuotesSnapshot(
      quotesFile,
      quoteSnapshot({
        gameId: first.game.id,
        platform: "PlayStation 5",
        regionKey: "PAL",
        status: "not_found",
        loosePriceCents: null,
        cibPriceCents: null,
        newPriceCents: null,
      }),
    );
    expect(service.getValuationForUser(context.userId)).toMatchObject({
      totalCents: 0,
      valuedItems: 0,
      unvaluedItems: 2,
      pendingItems: 0,
    });
  });

  it("lists deduplicated physical price targets (with UPC when available) for the scraper", () => {
    context.addItem({
      gameName: "Forspoken",
      platform: "PlayStation 5",
      region: "PAL ES",
      condition: "Molt bo",
    });
    context.addItem({
      gameName: "Forspoken",
      platform: "PlayStation 5",
      region: "PAL ES",
      condition: "Bo",
      productCode: "5021290092723",
    });
    context.addItem({
      gameName: "Forspoken",
      platform: "PlayStation 5",
      ownership: "digital",
    });
    context.addItem({
      gameName: "Gran Turismo",
      platform: "PlayStation",
      region: "US",
    });

    const service = createPricingService({ db: context.db, quotesFile });
    const targets = service.getTargets();
    expect(targets).toHaveLength(2);

    const forspoke = targets.find((target) => target.title === "Forspoken");
    expect(forspoke).toMatchObject({
      platform: "PlayStation 5",
      region: "PAL ES",
      regionKey: "PAL",
      upc: "5021290092723",
    });
    const granTurismo = targets.find((target) => target.title === "Gran Turismo");
    expect(granTurismo).toMatchObject({
      platform: "PlayStation",
      region: "US",
      regionKey: "US",
      upc: null,
    });
  });
});
