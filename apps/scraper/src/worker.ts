import {
  emptyQuotesSnapshot,
  priceQuoteKey,
  readQuotesSnapshot,
  writeQuotesSnapshot,
  type PriceTarget,
  type QuotesSnapshot,
  type StoredPriceQuote,
} from "@vgm/price-store";
import type { GamePriceProvider } from "@vgm/providers";

export interface RunPriceCycleOptions {
  targets: readonly PriceTarget[];
  quotesFile: string;
  provider: GamePriceProvider;
  refreshDays?: number;
  now?: () => Date;
  failureBackoffMs?: number;
  failedUntil?: Map<string, number>;
  onProgress?: (event: {
    key: string;
    target: PriceTarget;
    quote: StoredPriceQuote | null;
    error?: unknown;
  }) => void;
}

export interface PriceCycleResult {
  targetCount: number;
  updated: number;
  failed: number;
  skipped: number;
}

export function ensureQuotesConfigured(
  quotesFile: string,
  source: string,
  nowIso = new Date().toISOString(),
): QuotesSnapshot {
  const existing = readQuotesSnapshot(quotesFile);
  if (!existing) {
    const created = emptyQuotesSnapshot(true, source, nowIso);
    writeQuotesSnapshot(quotesFile, created);
    return created;
  }
  if (existing.configured !== true || existing.source !== source) {
    existing.configured = true;
    existing.source = source;
    existing.updatedAt = nowIso;
    writeQuotesSnapshot(quotesFile, existing);
  }
  return existing;
}

export function markQuotesDisabled(
  quotesFile: string,
  nowIso = new Date().toISOString(),
): QuotesSnapshot {
  const existing = readQuotesSnapshot(quotesFile);
  const snapshot = existing ?? emptyQuotesSnapshot(false, null, nowIso);
  snapshot.configured = false;
  snapshot.source = null;
  snapshot.updatedAt = nowIso;
  writeQuotesSnapshot(quotesFile, snapshot);
  return snapshot;
}

/**
 * Scrapes/fetches all targets whose quote is missing or older than refreshDays.
 * Fresh quotes (and not-found entries) are skipped; the shared snapshot is
 * atomically rewritten after each successful lookup so the read-only API sees
 * progress immediately.
 */
export async function runPriceCycle(options: RunPriceCycleOptions): Promise<PriceCycleResult> {
  const { targets, quotesFile, provider } = options;
  const now = options.now ?? (() => new Date());
  const refreshDays = Number.isFinite(options.refreshDays) && (options.refreshDays ?? 0) >= 1
    ? (options.refreshDays as number)
    : 7;
  const ttlMs = refreshDays * 24 * 60 * 60 * 1000;
  const failureBackoffMs = options.failureBackoffMs ?? 60 * 60 * 1000;
  const failedUntil = options.failedUntil ?? new Map<string, number>();

  const startedIso = now().toISOString();
  const snapshot = ensureQuotesConfigured(quotesFile, provider.name, startedIso);

  let updated = 0;
  let failed = 0;
  let skipped = 0;

  for (const target of targets) {
    const key = priceQuoteKey(target.gameId, target.platform, target.regionKey);
    const currentIso = now().toISOString();
    const existing = snapshot.quotes[key];
    if (existing && existing.expiresAt > currentIso) {
      skipped += 1;
      continue;
    }
    const failedAt = failedUntil.get(key);
    if (failedAt !== undefined && failedAt > now().getTime()) {
      skipped += 1;
      continue;
    }

    try {
      const result = await provider.lookup({
        title: target.title,
        platform: target.platform,
        region: target.region,
        upc: target.upc,
      });
      const fetchedDate = now();
      const fetchedAt = fetchedDate.toISOString();
      const expiresAt = new Date(fetchedDate.getTime() + ttlMs).toISOString();
      const quote: StoredPriceQuote = result
        ? {
            gameId: target.gameId,
            platform: target.platform,
            regionKey: target.regionKey,
            status: "matched",
            productId: result.productId,
            productName: result.productName,
            consoleName: result.consoleName,
            loosePriceCents: result.loosePriceCents,
            cibPriceCents: result.cibPriceCents,
            newPriceCents: result.newPriceCents,
            currency: result.currency || "USD",
            fetchedAt,
            expiresAt,
            updatedAt: fetchedAt,
          }
        : {
            gameId: target.gameId,
            platform: target.platform,
            regionKey: target.regionKey,
            status: "not_found",
            productId: null,
            productName: null,
            consoleName: null,
            loosePriceCents: null,
            cibPriceCents: null,
            newPriceCents: null,
            currency: "USD",
            fetchedAt,
            expiresAt,
            updatedAt: fetchedAt,
          };
      snapshot.quotes[key] = quote;
      snapshot.configured = true;
      snapshot.source = provider.name;
      snapshot.updatedAt = fetchedAt;
      writeQuotesSnapshot(quotesFile, snapshot);
      failedUntil.delete(key);
      updated += 1;
      options.onProgress?.({ key, target, quote });
    } catch (error) {
      failedUntil.set(key, now().getTime() + failureBackoffMs);
      failed += 1;
      options.onProgress?.({ key, target, quote: null, error });
    }
  }

  return { targetCount: targets.length, updated, failed, skipped };
}
