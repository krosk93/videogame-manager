import { and, eq } from "drizzle-orm";
import {
  games,
  libraryItems,
  products,
  type Db,
} from "@vgm/db";
import {
  priceQuoteKey,
  priceRegionKey,
  readQuotesSnapshot,
  type PriceTarget,
  type StoredPriceQuote,
} from "@vgm/price-store";
import { canonicalizePlatform } from "@vgm/providers";

export interface PricingServiceOptions {
  db: Db;
  /** Shared JSON snapshot written by the scraper container (mounted read-only). */
  quotesFile: string;
  now?: () => Date;
}

export interface ValuationSummary {
  configured: boolean;
  source: string | null;
  currency: string;
  totalCents: number;
  totalPhysicalItems: number;
  valuedItems: number;
  unvaluedItems: number;
  pendingItems: number;
  updatedAt: string | null;
}

interface PhysicalRow {
  itemId: string;
  gameId: string;
  gameName: string;
  platform: string;
  region: string | null;
  condition: string | null;
  productRegion: string | null;
  productCode: string | null;
  productGtin: string | null;
}

function normalizeText(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function positivePrice(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * Turns PriceCharting condition tiers into one approximate number for our
 * condition field. Missing/unknown conditions default to complete-in-box,
 * falling back to loose, then new.
 */
export function estimateQuoteValueCents(
  quote: Pick<
    StoredPriceQuote,
    "status" | "loosePriceCents" | "cibPriceCents" | "newPriceCents"
  >,
  condition: string | null | undefined,
): number | null {
  if (quote.status !== "matched") return null;
  const loose = positivePrice(quote.loosePriceCents);
  const cib = positivePrice(quote.cibPriceCents);
  const newPrice = positivePrice(quote.newPriceCents);
  const conditionKey = condition ? normalizeText(condition) : "";

  if (conditionKey === "nou" || conditionKey === "new" || conditionKey === "sealed") {
    return newPrice ?? cib ?? loose;
  }
  if (conditionKey === "acceptable") {
    return loose ?? cib ?? newPrice;
  }
  return cib ?? loose ?? newPrice;
}

export function createPricingService(options: PricingServiceOptions) {
  const { db, quotesFile } = options;
  const now = options.now ?? (() => new Date());

  function loadPhysicalRows(userId?: string): PhysicalRow[] {
    const query = db
      .select({
        itemId: libraryItems.id,
        gameId: games.id,
        gameName: games.name,
        platform: libraryItems.platform,
        region: libraryItems.region,
        condition: libraryItems.condition,
        productRegion: products.region,
        productCode: products.code,
        productGtin: products.gtin,
      })
      .from(libraryItems)
      .innerJoin(games, eq(libraryItems.gameId, games.id))
      .leftJoin(products, eq(libraryItems.productId, products.id));
    return (
      userId
        ? query
            .where(
              and(eq(libraryItems.userId, userId), eq(libraryItems.ownership, "physical")),
            )
            .all()
        : query.where(eq(libraryItems.ownership, "physical")).all()
    );
  }

  function targetFromRow(row: PhysicalRow): PriceTarget {
    const platform = canonicalizePlatform(row.platform) ?? row.platform;
    const region = row.region ?? row.productRegion ?? null;
    return {
      gameId: row.gameId,
      title: row.gameName,
      platform,
      region,
      regionKey: priceRegionKey(region),
      upc: row.productCode ?? row.productGtin ?? null,
    };
  }

  /** All physical game targets across all users, deduplicated by game/platform/region. */
  function getTargets(): PriceTarget[] {
    const rows = loadPhysicalRows();
    const targets = new Map<string, PriceTarget>();
    for (const row of rows) {
      const target = targetFromRow(row);
      const key = priceQuoteKey(target.gameId, target.platform, target.regionKey);
      const existing = targets.get(key);
      if (!existing) {
        targets.set(key, target);
      } else if (!existing.upc && target.upc) {
        targets.set(key, target);
      }
    }
    return [...targets.values()];
  }

  function getValuationForUser(userId: string): ValuationSummary {
    const rows = loadPhysicalRows(userId);
    const snapshot = readQuotesSnapshot(quotesFile);

    if (!snapshot?.configured) {
      return {
        configured: false,
        source: null,
        currency: "USD",
        totalCents: 0,
        totalPhysicalItems: rows.length,
        valuedItems: 0,
        unvaluedItems: rows.length,
        pendingItems: 0,
        updatedAt: null,
      };
    }

    const nowIso = now().toISOString();
    let totalCents = 0;
    let valuedItems = 0;
    let unvaluedItems = 0;
    let pendingItems = 0;
    let updatedAt: string | null = null;

    for (const row of rows) {
      const target = targetFromRow(row);
      const key = priceQuoteKey(target.gameId, target.platform, target.regionKey);
      const quote = snapshot.quotes[key];

      if (quote?.status === "matched") {
        const estimate = estimateQuoteValueCents(quote, row.condition);
        if (estimate !== null) {
          totalCents += estimate;
          valuedItems += 1;
          if (updatedAt === null || quote.fetchedAt > updatedAt) updatedAt = quote.fetchedAt;
        } else {
          unvaluedItems += 1;
        }
      } else {
        unvaluedItems += 1;
      }

      if (!quote || quote.expiresAt <= nowIso) {
        pendingItems += 1;
      }
    }

    return {
      configured: true,
      source: snapshot.source,
      currency: "USD",
      totalCents,
      totalPhysicalItems: rows.length,
      valuedItems,
      unvaluedItems,
      pendingItems,
      updatedAt,
    };
  }

  return { getValuationForUser, getTargets };
}

export type PricingService = ReturnType<typeof createPricingService>;
