import { existsSync } from "node:fs";
import {
  createBarcodeLookupProvider,
  createBarcodeReportProvider,
  createEanSearchProvider,
  createIgdbClient,
  createPriceChartingProvider,
  createTitleScreenProvider,
  createUpcItemDbProvider,
  createVaultProvider,
  type BarcodeProvider,
  type GameMetadataProvider,
  type GamePriceProvider,
  type TitleCodeProvider,
} from "@vgm/providers";
import { createLaunchBoxPlatformCatalog, createLaunchBoxProvider, type PlatformCatalog } from "@vgm/launchbox";
import {
  createPriceChartingScraperProvider,
  findChromeExecutable,
} from "./pricechartingScraper";
import { config } from "./config";

/**
 * Provider order is deliberate:
 * 1. Game-specific databases (Barcode Report, Vault) for accurate titles/platforms.
 * 2. Free general fallback (UPCitemdb trial).
 * 3. Paid/optional general databases (EAN-Search, Barcode Lookup).
 *
 * Providers without credentials are not registered, so they never appear in the
 * cache-source metadata and never slow down the chain.
 */
export function buildBarcodeProviders(): BarcodeProvider[] {
  const providers: BarcodeProvider[] = [];

  if (config.barcodeReportApiKey) {
    providers.push(createBarcodeReportProvider({ apiKey: config.barcodeReportApiKey }));
  }
  if (config.vaultApiKey) {
    providers.push(createVaultProvider({ apiKey: config.vaultApiKey }));
  }
  if (config.upcItemDbEnabled) {
    providers.push(createUpcItemDbProvider());
  }
  if (config.eanSearchToken) {
    providers.push(createEanSearchProvider({ token: config.eanSearchToken }));
  }
  if (config.barcodeLookupApiKey) {
    providers.push(createBarcodeLookupProvider({ apiKey: config.barcodeLookupApiKey }));
  }

  return providers;
}

/**
 * Metadata priority chain:
 * 1. LaunchBox offline catalog (local SQLite import) when present.
 * 2. IGDB (Twitch OAuth) as fallback when LaunchBox has no match.
 */
export function buildMetadataProviders(): GameMetadataProvider[] {
  const providers: GameMetadataProvider[] = [];

  if (existsSync(config.launchboxDbPath)) {
    providers.push(
      createLaunchBoxProvider({
        dbPath: config.launchboxDbPath,
        coverRegion: config.launchboxCoverRegion,
      }),
    );
  }

  if (config.igdbClientId && config.igdbClientSecret) {
    providers.push(
      createIgdbClient({
        clientId: config.igdbClientId,
        clientSecret: config.igdbClientSecret,
      }),
    );
  }

  return providers;
}

/**
 * Price provider for approximate valuations.
 * - `auto` (default): official API if PRICECHARTING_TOKEN is set, otherwise the
 *   free Chrome-backed PriceCharting scraper (when Chrome/Chromium is available).
 * - `api`, `scraper`, `off`: explicit selection.
 */
export function buildPriceProvider(): GamePriceProvider | undefined {
  const source = config.priceSource || "auto";
  if (source === "off") return undefined;

  const useApi =
    source === "api" || (source === "auto" && Boolean(config.priceChartingToken));
  if (useApi) {
    if (!config.priceChartingToken) return undefined;
    return createPriceChartingProvider({ token: config.priceChartingToken });
  }

  if (source === "scraper" || source === "auto") {
    const chromePath = findChromeExecutable(config.priceScraperChromePath);
    if (!chromePath) return undefined;
    return createPriceChartingScraperProvider({
      chromePath,
      headless: config.priceScraperHeadless,
      timeoutMs: config.priceScraperTimeoutMs,
      minIntervalMs: config.priceScraperMinIntervalMs,
    });
  }

  return undefined;
}

/** LaunchBox distinct-title totals per canonical platform (for coverage). */
export function buildPlatformCatalog(): PlatformCatalog {
  return createLaunchBoxPlatformCatalog({ dbPath: config.launchboxDbPath });
}

/** Publisher/disc serial resolver (SLES-53044, SLUS-20872, …). */
export function buildTitleCodeProvider(): TitleCodeProvider | undefined {
  if (!config.titleScreenEnabled) return undefined;
  return createTitleScreenProvider();
}
