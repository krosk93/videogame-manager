import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

export type StoredQuoteStatus = "matched" | "not_found";

/** Quote persisted by the scraper container in the shared price volume. */
export interface StoredPriceQuote {
  gameId: string;
  platform: string;
  regionKey: string;
  status: StoredQuoteStatus;
  productId: string | null;
  productName: string | null;
  consoleName: string | null;
  loosePriceCents: number | null;
  cibPriceCents: number | null;
  newPriceCents: number | null;
  currency: string;
  fetchedAt: string;
  expiresAt: string;
  updatedAt: string;
}

export interface QuotesSnapshot {
  version: 1;
  updatedAt: string;
  configured: boolean;
  source: string | null;
  quotes: Record<string, StoredPriceQuote>;
}

export interface PriceTarget {
  gameId: string;
  title: string;
  platform: string;
  region: string | null;
  regionKey: string;
  upc: string | null;
}

export function priceRegionKey(region: string | null | undefined): string {
  if (!region) return "";
  const value = region.toUpperCase();
  if (value.includes("PAL")) return "PAL";
  if (value === "JP" || value.includes("JAPAN") || value.includes("NTSC JP")) return "JP";
  if (value.includes("US") || value.includes("CA") || value.includes("NTSC")) return "US";
  return "";
}

export function priceQuoteKey(gameId: string, platform: string, regionKey: string): string {
  return `${gameId}::${platform}::${regionKey}`;
}

export function emptyQuotesSnapshot(
  configured = false,
  source: string | null = null,
  nowIso = new Date().toISOString(),
): QuotesSnapshot {
  return { version: 1, updatedAt: nowIso, configured, source, quotes: {} };
}

/**
 * Reads the shared snapshot written by the scraper container. Returns null when
 * the file does not exist or is unreadable/invalid (e.g. scraper not started).
 */
export function readQuotesSnapshot(filePath: string): QuotesSnapshot | null {
  try {
    const parsed = JSON.parse(readFileSync(filePath, "utf8")) as Partial<QuotesSnapshot> | null;
    if (!parsed || typeof parsed !== "object" || parsed.version !== 1) return null;
    if (!parsed.quotes || typeof parsed.quotes !== "object") return null;
    return {
      version: 1,
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : "",
      configured: Boolean(parsed.configured),
      source: typeof parsed.source === "string" ? parsed.source : null,
      quotes: parsed.quotes,
    };
  } catch {
    return null;
  }
}

/** Atomically replaces the shared snapshot (temp file + rename). */
export function writeQuotesSnapshot(filePath: string, snapshot: QuotesSnapshot): void {
  mkdirSync(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tempPath, `${JSON.stringify(snapshot, null, 2)}\n`, "utf8");
  renameSync(tempPath, filePath);
}

export function removeQuoteFromSnapshot(snapshot: QuotesSnapshot, key: string): void {
  delete snapshot.quotes[key];
}
