import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import {
  games,
  libraryItems,
  priceQuotes,
  products,
  type Db,
  type PriceQuoteRow,
} from "@vgm/db";
import { canonicalizePlatform, type GamePriceProvider } from "@vgm/providers";

export interface PricingServiceOptions {
  db: Db;
  provider?: GamePriceProvider;
  /** How long a quote (or not-found result) is trusted. Default 7 days. */
  ttlMs?: number;
  /** Cooldown after a provider failure to avoid hammering it. */
  failureBackoffMs?: number;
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

interface PriceJob {
  gameId: string;
  title: string;
  platform: string;
  region: string | null;
  regionKey: string;
  upc: string | null;
}

const DEFAULT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const DEFAULT_FAILURE_BACKOFF_MS = 60 * 60 * 1000;

function normalizeText(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

export function regionPriceKey(region: string | null | undefined): string {
  if (!region) return "";
  const value = region.toUpperCase();
  if (value.includes("PAL")) return "PAL";
  if (value === "JP" || value.includes("JAPAN") || value.includes("NTSC JP")) return "JP";
  if (value.includes("US") || value.includes("CA") || value.includes("NTSC")) return "US";
  return "";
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
    PriceQuoteRow,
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

function priceKey(gameId: string, platform: string, regionKey: string): string {
  return `${gameId}::${platform}::${regionKey}`;
}

export function createPricingService(options: PricingServiceOptions) {
  const { db, provider } = options;
  const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
  const failureBackoffMs = options.failureBackoffMs ?? DEFAULT_FAILURE_BACKOFF_MS;
  const now = options.now ?? (() => new Date());

  const queue: PriceJob[] = [];
  const activeKeys = new Set<string>();
  const failedUntil = new Map<string, number>();
  const idleWaiters: Array<() => void> = [];
  let processing = false;

  function keyForJob(job: PriceJob): string {
    return priceKey(job.gameId, job.platform, job.regionKey);
  }

  function isBackedOff(key: string): boolean {
    const until = failedUntil.get(key);
    if (!until) return false;
    if (until > now().getTime()) return true;
    failedUntil.delete(key);
    return false;
  }

  function notifyIdleIfNeeded(): void {
    if (processing || queue.length > 0) return;
    const waiters = idleWaiters.splice(0);
    for (const resolve of waiters) resolve();
  }

  async function processQueue(): Promise<void> {
    if (processing || !provider) return;
    processing = true;
    try {
      while (queue.length > 0) {
        const job = queue.shift();
        if (!job) break;
        const key = keyForJob(job);
        try {
          const quote = await provider.lookup({
            title: job.title,
            platform: job.platform,
            region: job.region,
            upc: job.upc,
          });
          const fetchedDate = now();
          const fetchedAt = fetchedDate.toISOString();
          const expiresAt = new Date(fetchedDate.getTime() + ttlMs).toISOString();
          const base = {
            source: provider.name,
            fetchedAt,
            expiresAt,
            updatedAt: fetchedAt,
          };

          if (quote) {
            db.insert(priceQuotes)
              .values({
                id: randomUUID(),
                gameId: job.gameId,
                platform: job.platform,
                regionKey: job.regionKey,
                ...base,
                status: "matched",
                productId: quote.productId,
                productName: quote.productName,
                consoleName: quote.consoleName,
                loosePriceCents: quote.loosePriceCents,
                cibPriceCents: quote.cibPriceCents,
                newPriceCents: quote.newPriceCents,
                currency: quote.currency || "USD",
                raw: quote.raw === undefined ? null : JSON.stringify(quote.raw),
              })
              .onConflictDoUpdate({
                target: [priceQuotes.gameId, priceQuotes.platform, priceQuotes.regionKey],
                set: {
                  ...base,
                  status: "matched",
                  productId: quote.productId,
                  productName: quote.productName,
                  consoleName: quote.consoleName,
                  loosePriceCents: quote.loosePriceCents,
                  cibPriceCents: quote.cibPriceCents,
                  newPriceCents: quote.newPriceCents,
                  currency: quote.currency || "USD",
                  raw: quote.raw === undefined ? null : JSON.stringify(quote.raw),
                },
              })
              .run();
          } else {
            db.insert(priceQuotes)
              .values({
                id: randomUUID(),
                gameId: job.gameId,
                platform: job.platform,
                regionKey: job.regionKey,
                ...base,
                status: "not_found",
                productId: null,
                productName: null,
                consoleName: null,
                loosePriceCents: null,
                cibPriceCents: null,
                newPriceCents: null,
                currency: "USD",
                raw: null,
              })
              .onConflictDoUpdate({
                target: [priceQuotes.gameId, priceQuotes.platform, priceQuotes.regionKey],
                set: {
                  ...base,
                  status: "not_found",
                  productId: null,
                  productName: null,
                  consoleName: null,
                  loosePriceCents: null,
                  cibPriceCents: null,
                  newPriceCents: null,
                  currency: "USD",
                  raw: null,
                },
              })
              .run();
          }
          failedUntil.delete(key);
        } catch {
          // Do not overwrite a previous valid quote on transient provider errors.
          failedUntil.set(key, now().getTime() + failureBackoffMs);
        } finally {
          activeKeys.delete(key);
        }
      }
    } finally {
      processing = false;
      notifyIdleIfNeeded();
    }
  }

  function enqueue(job: PriceJob): boolean {
    if (!provider) return false;
    const key = keyForJob(job);
    if (activeKeys.has(key) || isBackedOff(key)) return false;
    activeKeys.add(key);
    queue.push(job);
    void processQueue();
    return true;
  }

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

  function jobFromRow(row: PhysicalRow): PriceJob {
    const platform = canonicalizePlatform(row.platform) ?? row.platform;
    const region = row.region ?? row.productRegion ?? null;
    return {
      gameId: row.gameId,
      title: row.gameName,
      platform,
      region,
      regionKey: regionPriceKey(region),
      upc: row.productCode ?? row.productGtin ?? null,
    };
  }

  function loadQuotes(): Map<string, PriceQuoteRow> {
    const rows = db.select().from(priceQuotes).all();
    return new Map(
      rows.map((row) => [priceKey(row.gameId, row.platform, row.regionKey), row]),
    );
  }

  function getValuationForUser(userId: string): ValuationSummary {
    const rows = loadPhysicalRows(userId);
    const quotes = loadQuotes();
    const nowIso = now().toISOString();

    let totalCents = 0;
    let valuedItems = 0;
    let unvaluedItems = 0;
    let pendingItems = 0;
    let updatedAt: string | null = null;

    for (const row of rows) {
      const job = jobFromRow(row);
      const key = keyForJob(job);
      const quote = quotes.get(key);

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

      const expired = !quote || quote.expiresAt <= nowIso;
      if (provider && expired && !isBackedOff(key)) {
        pendingItems += 1;
        enqueue(job);
      }
    }

    return {
      configured: Boolean(provider),
      source: provider?.name ?? null,
      currency: "USD",
      totalCents,
      totalPhysicalItems: rows.length,
      valuedItems,
      unvaluedItems,
      pendingItems,
      updatedAt,
    };
  }

  /** Enqueues every missing or expired quote used by physical library items. */
  function refreshAllDue(): number {
    if (!provider) return 0;
    const rows = loadPhysicalRows();
    const quotes = loadQuotes();
    const nowIso = now().toISOString();
    const seen = new Set<string>();
    let enqueued = 0;

    for (const row of rows) {
      const job = jobFromRow(row);
      const key = keyForJob(job);
      if (seen.has(key)) continue;
      seen.add(key);
      const quote = quotes.get(key);
      if (quote && quote.expiresAt > nowIso) continue;
      if (isBackedOff(key)) continue;
      if (enqueue(job)) enqueued += 1;
    }
    return enqueued;
  }

  function whenIdle(): Promise<void> {
    if (!processing && queue.length === 0) return Promise.resolve();
    return new Promise((resolve) => idleWaiters.push(resolve));
  }

  return {
    getValuationForUser,
    refreshAllDue,
    whenIdle,
  };
}

export type PricingService = ReturnType<typeof createPricingService>;
