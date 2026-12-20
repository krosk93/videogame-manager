import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(here, "../../..");

// Load optional root .env without an extra dependency (Node 22+).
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

const rawDatabasePath = process.env.DATABASE_PATH;
const databasePath = rawDatabasePath
  ? path.isAbsolute(rawDatabasePath)
    ? rawDatabasePath
    : path.resolve(projectRoot, rawDatabasePath)
  : path.join(projectRoot, "data", "videogames.db");

const rawLaunchboxPath = process.env.LAUNCHBOX_DB_PATH;
const launchboxDbPath = rawLaunchboxPath
  ? path.isAbsolute(rawLaunchboxPath)
    ? rawLaunchboxPath
    : path.resolve(projectRoot, rawLaunchboxPath)
  : path.join(projectRoot, "data", "launchbox", "launchbox.db");

const rawQuotesFile = process.env.PRICE_QUOTES_FILE;
const priceQuotesFile = rawQuotesFile
  ? path.isAbsolute(rawQuotesFile)
    ? rawQuotesFile
    : path.resolve(projectRoot, rawQuotesFile)
  : path.join(projectRoot, "data", "prices", "quotes.json");

const rawCoverRegion = process.env.LAUNCHBOX_COVER_REGION;
const launchboxCoverRegion: "es" | "eu" | "us" | "jp" =
  rawCoverRegion === "eu" || rawCoverRegion === "us" || rawCoverRegion === "jp"
    ? rawCoverRegion
    : "es";

const env = (name: string): string | undefined => {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
};

export const config = {
  port: Number(process.env.PORT ?? 3001),
  host: process.env.HOST ?? "127.0.0.1",
  databasePath,
  webOrigin: process.env.WEB_ORIGIN ?? "http://localhost:5173",
  cookieSecure: bool(process.env.COOKIE_SECURE, process.env.NODE_ENV === "production"),
  negativeCacheTtlDays: Number(process.env.NEGATIVE_CACHE_TTL_DAYS ?? 7),
  upcItemDbEnabled: bool(process.env.UPCITEMDB_ENABLED, true),

  // Optional barcode providers (only registered when configured).
  barcodeReportApiKey: env("BARCODE_REPORT_API_KEY"),
  vaultApiKey: env("VAULT_API_KEY"),
  eanSearchToken: env("EAN_SEARCH_TOKEN"),
  barcodeLookupApiKey: env("BARCODE_LOOKUP_API_KEY"),

  // Optional IGDB metadata enrichment (Twitch application credentials).
  igdbClientId: env("IGDB_CLIENT_ID"),
  igdbClientSecret: env("IGDB_CLIENT_SECRET"),

  // Title Screen API for publisher/disc serial codes (SLES-53044…). Free, no key.
  titleScreenEnabled: bool(process.env.TITLESCREEN_ENABLED, true),

  // Approximate valuations: API only reads the shared snapshot written by the
  // scraper container (mounted read-only) and exposes internal target list.
  priceQuotesFile,
  priceInternalToken: env("PRICE_INTERNAL_TOKEN") ?? "local-price-scraper",

  // Offline LaunchBox catalog (priority metadata source when the DB exists).
  launchboxDbPath,
  launchboxCoverRegion,
};
