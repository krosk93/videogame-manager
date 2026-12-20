import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  priceQuoteKey,
  readQuotesSnapshot,
  type PriceTarget,
} from "@vgm/price-store";
import type { GamePriceLookupInput, GamePriceProvider, GamePriceQuote } from "@vgm/providers";
import {
  ensureQuotesConfigured,
  markQuotesDisabled,
  runPriceCycle,
} from "../src/worker";

const DAY = 24 * 60 * 60 * 1000;

class FakeProvider implements GamePriceProvider {
  name = "pricecharting";
  calls: GamePriceLookupInput[] = [];
  result: GamePriceQuote | null = {
    source: "pricecharting",
    productId: "4949976",
    productName: "Forspoken",
    consoleName: "PAL Playstation 5",
    loosePriceCents: 550,
    cibPriceCents: 741,
    newPriceCents: 1046,
    currency: "USD",
  };
  error: Error | null = null;

  async lookup(input: GamePriceLookupInput): Promise<GamePriceQuote | null> {
    this.calls.push(input);
    if (this.error) throw this.error;
    return this.result;
  }
}

const FORSPOKEN: PriceTarget = {
  gameId: "game-1",
  title: "Forspoken",
  platform: "PlayStation 5",
  region: "PAL ES",
  regionKey: "PAL",
  upc: "5021290092723",
};
const TEKKEN: PriceTarget = {
  gameId: "game-2",
  title: "Tekken 5",
  platform: "PlayStation 2",
  region: "PAL ES",
  regionKey: "PAL",
  upc: null,
};

describe("scraper price cycle", () => {
  let dir: string;
  let quotesFile: string;

  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), "vgm-scraper-worker-"));
    quotesFile = path.join(dir, "quotes.json");
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("writes shared snapshot atomically, skips fresh quotes and refreshes after 7 days", async () => {
    const provider = new FakeProvider();
    let current = new Date("2026-12-20T12:00:00.000Z");
    const options = {
      targets: [FORSPOKEN, TEKKEN],
      quotesFile,
      provider,
      refreshDays: 7,
      now: () => current,
      failedUntil: new Map<string, number>(),
    };

    const first = await runPriceCycle(options);
    expect(first).toEqual({ targetCount: 2, updated: 2, failed: 0, skipped: 0 });
    expect(provider.calls).toHaveLength(2);
    expect(provider.calls[0]).toMatchObject({
      title: "Forspoken",
      platform: "PlayStation 5",
      region: "PAL ES",
      upc: "5021290092723",
    });
    expect(readFileSync(quotesFile, "utf8")).toContain('"version": 1');

    const snapshot = readQuotesSnapshot(quotesFile);
    expect(snapshot).toMatchObject({ configured: true, source: "pricecharting" });
    expect(snapshot?.quotes[priceQuoteKey("game-1", "PlayStation 5", "PAL")]).toMatchObject({
      status: "matched",
      cibPriceCents: 741,
      fetchedAt: "2026-12-20T12:00:00.000Z",
      expiresAt: "2026-12-27T12:00:00.000Z",
    });

    const second = await runPriceCycle(options);
    expect(second).toEqual({ targetCount: 2, updated: 0, failed: 0, skipped: 2 });
    expect(provider.calls).toHaveLength(2);

    provider.result = { ...provider.result!, cibPriceCents: 900 };
    current = new Date(current.getTime() + 8 * DAY);
    const third = await runPriceCycle(options);
    expect(third).toEqual({ targetCount: 2, updated: 2, failed: 0, skipped: 0 });
    expect(provider.calls).toHaveLength(4);
    expect(
      readQuotesSnapshot(quotesFile)?.quotes[priceQuoteKey("game-1", "PlayStation 5", "PAL")]
        ?.cibPriceCents,
    ).toBe(900);
  });

  it("caches not-found results, preserves previous quote on failure and backs off", async () => {
    const provider = new FakeProvider();
    provider.result = null;
    let current = new Date("2026-12-20T12:00:00.000Z");
    const failedUntil = new Map<string, number>();
    const run = () =>
      runPriceCycle({
        targets: [FORSPOKEN],
        quotesFile,
        provider,
        refreshDays: 7,
        failureBackoffMs: 60 * 60 * 1000,
        now: () => current,
        failedUntil,
      });

    await run();
    const notFound = readQuotesSnapshot(quotesFile)?.quotes[
      priceQuoteKey("game-1", "PlayStation 5", "PAL")
    ];
    expect(notFound).toMatchObject({
      status: "not_found",
      cibPriceCents: null,
      fetchedAt: "2026-12-20T12:00:00.000Z",
      expiresAt: "2026-12-27T12:00:00.000Z",
    });

    // Still fresh -> skipped.
    expect(await run()).toMatchObject({ updated: 0, skipped: 1 });
    expect(provider.calls).toHaveLength(1);

    // After expiry, a provider error keeps the old row and triggers backoff.
    current = new Date(current.getTime() + 8 * DAY);
    provider.error = new Error("Cloudflare challenge");
    expect(await run()).toMatchObject({ updated: 0, failed: 1, skipped: 0 });
    expect(
      readQuotesSnapshot(quotesFile)?.quotes[priceQuoteKey("game-1", "PlayStation 5", "PAL")]
        ?.fetchedAt,
    ).toBe("2026-12-20T12:00:00.000Z");
    expect(provider.calls).toHaveLength(2);

    // Backoff suppresses retries on subsequent cycles.
    expect(await run()).toMatchObject({ updated: 0, failed: 0, skipped: 1 });
    expect(provider.calls).toHaveLength(2);

    // Backoff expired -> retry succeeds and overwrites with matched quote.
    current = new Date(current.getTime() + 2 * 60 * 60 * 1000);
    provider.error = null;
    provider.result = {
      source: "pricecharting",
      productId: "4949976",
      productName: "Forspoken",
      consoleName: "PAL Playstation 5",
      loosePriceCents: 600,
      cibPriceCents: 800,
      newPriceCents: 1200,
      currency: "USD",
    };
    expect(await run()).toMatchObject({ updated: 1, failed: 0 });
    expect(
      readQuotesSnapshot(quotesFile)?.quotes[priceQuoteKey("game-1", "PlayStation 5", "PAL")],
    ).toMatchObject({ status: "matched", cibPriceCents: 800 });
    expect(provider.calls).toHaveLength(3);
  });

  it("writes initial configured metadata and disabled state while preserving quotes", () => {
    const initial = ensureQuotesConfigured(
      quotesFile,
      "pricecharting",
      "2026-12-20T12:00:00.000Z",
    );
    expect(initial).toMatchObject({
      configured: true,
      source: "pricecharting",
      quotes: {},
    });
    expect(readQuotesSnapshot(quotesFile)).toMatchObject({
      configured: true,
      source: "pricecharting",
      updatedAt: "2026-12-20T12:00:00.000Z",
    });

    const disabled = markQuotesDisabled(quotesFile, "2026-12-21T12:00:00.000Z");
    expect(disabled).toMatchObject({
      configured: false,
      source: null,
      updatedAt: "2026-12-21T12:00:00.000Z",
    });
    expect(readQuotesSnapshot(quotesFile)).toMatchObject({ configured: false, source: null });
  });
});
