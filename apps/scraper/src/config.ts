import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(here, "../../..");
const envPath = path.join(projectRoot, ".env");
if (existsSync(envPath)) {
  try {
    process.loadEnvFile(envPath);
  } catch {
    // Ignore malformed or unreadable .env files.
  }
}

function bool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  return value !== "0" && value.toLowerCase() !== "false";
}

function resolvePath(value: string | undefined, fallback: string): string {
  if (!value) return fallback;
  return path.isAbsolute(value) ? value : path.resolve(projectRoot, value);
}

const env = (name: string): string | undefined => {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
};

export const config = {
  apiBaseUrl: (env("API_BASE_URL") ?? "http://127.0.0.1:3001").replace(/\/$/, ""),
  priceInternalToken: env("PRICE_INTERNAL_TOKEN") ?? "local-price-scraper",
  quotesFile: resolvePath(env("PRICE_QUOTES_FILE"), path.join(projectRoot, "data/prices/quotes.json")),
  flareSolverrUrl: env("FLARESOLVERR_URL"),
  flareSolverrSession: env("FLARESOLVERR_SESSION") ?? "vgm-scraper",

  priceSource: (env("PRICE_SOURCE") ?? "auto").toLowerCase(),
  priceChartingToken: env("PRICECHARTING_TOKEN"),
  scraperChromePath: env("PRICE_SCRAPER_CHROME_PATH") ?? env("CHROME_PATH"),
  scraperHeadless: bool(process.env.PRICE_SCRAPER_HEADLESS, false),
  scraperTimeoutMs: Number(process.env.PRICE_SCRAPER_TIMEOUT_MS ?? 45_000),
  scraperMinIntervalMs: Number(process.env.PRICE_SCRAPER_MIN_INTERVAL_MS ?? 2_500),
  scraperPollSeconds: Number(process.env.PRICE_SCRAPER_POLL_SECONDS ?? 30),
  refreshDays: Number(process.env.PRICE_REFRESH_DAYS ?? 7),
  failureBackoffMinutes: Number(process.env.PRICE_SCRAPER_FAILURE_BACKOFF_MINUTES ?? 60),
};
