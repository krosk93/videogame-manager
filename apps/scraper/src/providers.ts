import {
  createPriceChartingProvider,
  type GamePriceProvider,
} from "@vgm/providers";
import { config } from "./config";
import { createFlareSolverrPriceProvider } from "./flaresolverrScraper";
import {
  createPriceChartingScraperProvider,
  findChromeExecutable,
} from "./pricechartingScraper";

/**
 * auto (default): official API if PRICECHARTING_TOKEN is set, otherwise the
 * free Chrome-backed PriceCharting scraper when Chrome/Chromium is available.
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
    // Preferred in Docker: delegate Cloudflare to a FlareSolverr sidecar.
    if (config.flareSolverrUrl) {
      return createFlareSolverrPriceProvider({
        solverUrl: config.flareSolverrUrl,
        session: config.flareSolverrSession,
        timeoutMs: Math.max(config.scraperTimeoutMs, 15_000),
      });
    }
    const chromePath = findChromeExecutable(config.scraperChromePath);
    if (!chromePath) return undefined;
    return createPriceChartingScraperProvider({
      chromePath,
      headless: config.scraperHeadless,
      timeoutMs: config.scraperTimeoutMs,
      minIntervalMs: config.scraperMinIntervalMs,
    });
  }

  return undefined;
}
