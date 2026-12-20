import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import {
  games,
  libraryItems,
  openDatabase,
  priceQuotes,
  products,
  seedCatalog,
  users,
  type Db,
  type LibraryItemRow,
} from "@vgm/db";
import type { GamePriceProvider, GamePriceQuote } from "@vgm/providers";
import {
  createPricingService,
  estimateQuoteValueCents,
} from "../src/pricing";

const DAY = 24 * 60 * 60 * 1000;

class FakePriceProvider implements GamePriceProvider {
  name = "pricecharting";
  calls: Array<{ title: string; platform: string; region?: string | null; upc?: string | null }> = [];
  quotes = new Map<string, GamePriceQuote | null>();
  error: Error | null = null;

  async lookup(input: { title: string; platform: string; region?: string | null; upc?: string | null }) {
    this.calls.push(input);
    if (this.error) throw this.error;
    const key = `${input.title}|${input.platform}|${input.region ?? ""}`;
    return this.quotes.get(key) ?? this.quotes.get("*") ?? null;
  }
}

function quote(overrides: Partial<GamePriceQuote> = {}): GamePriceQuote {
  return {
    source: "pricecharting",
    productId: "4654019",
    productName: "Forspoken",
    consoleName: "PAL Playstation 5",
    loosePriceCents: 1200,
    cibPriceCents: 2500,
    newPriceCents: 5000,
    currency: "USD",
    ...overrides,
  };
}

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
    return row;
  };

  return { db, sqlite, userId, addItem };
}

describe("estimateQuoteValueCents", () => {
  const base = {
    status: "matched",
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

describe("pricing service", () => {
  it("caches a quote for 7 days, then refreshes it and updates the valuation", async () => {
    const { db, sqlite, userId, addItem } = setup();
    try {
      addItem({
        gameName: "Forspoken",
        platform: "PlayStation 5",
        region: "PAL ES",
        condition: "Molt bo",
        productCode: "5021290092723",
      });
      const provider = new FakePriceProvider();
      provider.quotes.set("Forspoken|PlayStation 5|PAL ES", quote());
      let current = new Date("2026-12-20T12:00:00.000Z");
      const service = createPricingService({
        db,
        provider,
        ttlMs: 7 * DAY,
        now: () => current,
      });

      const first = service.getValuationForUser(userId);
      expect(first).toMatchObject({
        configured: true,
        source: "pricecharting",
        currency: "USD",
        totalCents: 0,
        totalPhysicalItems: 1,
        valuedItems: 0,
        unvaluedItems: 1,
        pendingItems: 1,
      });
      await service.whenIdle();

      const second = service.getValuationForUser(userId);
      expect(second).toMatchObject({
        totalCents: 2500,
        valuedItems: 1,
        unvaluedItems: 0,
        pendingItems: 0,
        updatedAt: "2026-12-20T12:00:00.000Z",
      });
      expect(provider.calls).toHaveLength(1);
      expect(provider.calls[0]).toMatchObject({
        title: "Forspoken",
        platform: "PlayStation 5",
        region: "PAL ES",
        upc: "5021290092723",
      });

      current = new Date(current.getTime() + 6 * DAY);
      expect(service.getValuationForUser(userId).pendingItems).toBe(0);
      expect(provider.calls).toHaveLength(1);

      provider.quotes.set(
        "Forspoken|PlayStation 5|PAL ES",
        quote({ cibPriceCents: 2900 }),
      );
      current = new Date(current.getTime() + 2 * DAY);
      const stale = service.getValuationForUser(userId);
      expect(stale).toMatchObject({ totalCents: 2500, valuedItems: 1, pendingItems: 1 });
      await service.whenIdle();

      const refreshed = service.getValuationForUser(userId);
      expect(refreshed).toMatchObject({ totalCents: 2900, valuedItems: 1, pendingItems: 0 });
      expect(provider.calls).toHaveLength(2);

      const stored = db.select().from(priceQuotes).all();
      expect(stored).toHaveLength(1);
      expect(stored[0]).toMatchObject({
        platform: "PlayStation 5",
        regionKey: "PAL",
        status: "matched",
        cibPriceCents: 2900,
      });
    } finally {
      sqlite.close();
    }
  });

  it("caches not-found results, ignores digital items and can refresh all due quotes", async () => {
    const { db, sqlite, userId, addItem } = setup();
    try {
      addItem({ gameName: "Forspoken", platform: "PlayStation 5", condition: "Bo" });
      addItem({
        gameName: "Forspoken",
        platform: "PlayStation 5",
        ownership: "digital",
        condition: "Nou",
      });
      const provider = new FakePriceProvider();
      provider.quotes.set("*", null);
      let current = new Date("2026-12-20T12:00:00.000Z");
      const service = createPricingService({ db, provider, now: () => current });

      expect(service.refreshAllDue()).toBe(1);
      await service.whenIdle();
      expect(provider.calls).toHaveLength(1);

      const valuation = service.getValuationForUser(userId);
      expect(valuation).toMatchObject({
        totalPhysicalItems: 1,
        valuedItems: 0,
        unvaluedItems: 1,
        pendingItems: 0,
        totalCents: 0,
      });

      current = new Date(current.getTime() + 8 * DAY);
      expect(service.getValuationForUser(userId).pendingItems).toBe(1);
      await service.whenIdle();
      expect(provider.calls).toHaveLength(2);
    } finally {
      sqlite.close();
    }
  });

  it("keeps the previous quote on provider failure and backs off before retrying", async () => {
    const { db, sqlite, userId, addItem } = setup();
    try {
      addItem({
        gameName: "Forspoken",
        platform: "PlayStation 5",
        region: "US",
        condition: "Com nou",
      });
      const provider = new FakePriceProvider();
      provider.quotes.set("Forspoken|PlayStation 5|US", quote({ cibPriceCents: 2000 }));
      let current = new Date("2026-12-20T12:00:00.000Z");
      const service = createPricingService({
        db,
        provider,
        now: () => current,
        failureBackoffMs: 60 * 60 * 1000,
      });

      service.getValuationForUser(userId);
      await service.whenIdle();

      current = new Date(current.getTime() + 8 * DAY);
      provider.error = new Error("down");
      expect(service.getValuationForUser(userId)).toMatchObject({
        totalCents: 2000,
        valuedItems: 1,
        pendingItems: 1,
      });
      await service.whenIdle();
      expect(provider.calls).toHaveLength(2);

      // Backoff suppresses another request and the stale quote remains valued.
      expect(service.getValuationForUser(userId)).toMatchObject({
        totalCents: 2000,
        pendingItems: 0,
      });
      expect(provider.calls).toHaveLength(2);

      current = new Date(current.getTime() + 2 * 60 * 60 * 1000);
      provider.error = null;
      provider.quotes.set("Forspoken|PlayStation 5|US", quote({ cibPriceCents: 2600 }));
      expect(service.getValuationForUser(userId).pendingItems).toBe(1);
      await service.whenIdle();
      expect(service.getValuationForUser(userId)).toMatchObject({
        totalCents: 2600,
        valuedItems: 1,
        pendingItems: 0,
      });
      expect(provider.calls).toHaveLength(3);
    } finally {
      sqlite.close();
    }
  });

  it("reports disabled pricing when no provider is configured", () => {
    const { db, sqlite, userId, addItem } = setup();
    try {
      addItem({ gameName: "Forspoken", platform: "PlayStation 5", condition: "Bo" });
      const service = createPricingService({ db });
      expect(service.getValuationForUser(userId)).toMatchObject({
        configured: false,
        source: null,
        totalCents: 0,
        totalPhysicalItems: 1,
        valuedItems: 0,
        unvaluedItems: 1,
        pendingItems: 0,
      });
      expect(service.refreshAllDue()).toBe(0);
    } finally {
      sqlite.close();
    }
  });
});
