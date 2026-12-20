import type { FastifyRequest } from "fastify";
import { openDatabase, seedCatalog } from "@vgm/db";
import { buildApp } from "./app";
import { normalizeStoredPlatforms } from "./catalog";
import { config } from "./config";
import { createPricingService } from "./pricing";
import {
  buildBarcodeProviders,
  buildMetadataProviders,
  buildPlatformCatalog,
  buildPriceProvider,
  buildTitleCodeProvider,
} from "./providers";

const { db, sqlite } = openDatabase(config.databasePath);
seedCatalog(db);
normalizeStoredPlatforms(db);

const providers = buildBarcodeProviders();
const metadataProviders = buildMetadataProviders();
const platformCatalog = buildPlatformCatalog();
const priceProvider = buildPriceProvider();
const pricing = createPricingService({
  db,
  provider: priceProvider,
  ttlMs: config.priceRefreshDays * 24 * 60 * 60 * 1000,
});
const titleCodeProvider = buildTitleCodeProvider();

const app = buildApp({
  db,
  providers,
  metadataProviders,
  platformCatalog,
  pricing,
  titleCodeProvider,
  logger: {
    level: "info",
    redact: {
      paths: [
        "req.headers.cookie",
        "req.headers.authorization",
        'res.headers["set-cookie"]',
      ],
      censor: "[redacted]",
    },
    // Never log query strings: tokens or sensitive search terms must not reach logs.
    serializers: {
      req(request: FastifyRequest) {
        return {
          method: request.method,
          url: request.url.split("?")[0],
          version: request.raw.httpVersion,
          host: request.headers.host,
          remoteAddress: request.ip,
        };
      },
    },
  },
  negativeCacheTtlMs: config.negativeCacheTtlDays * 24 * 60 * 60 * 1000,
  corsOrigins: [config.webOrigin, "http://127.0.0.1:5173", "http://localhost:5173"],
  cookieSecure: config.cookieSecure,
});

let priceRefreshTimer: NodeJS.Timeout | null = null;
let priceRefreshStartupTimer: NodeJS.Timeout | null = null;

async function shutdown(signal: string) {
  if (priceRefreshTimer) clearInterval(priceRefreshTimer);
  if (priceRefreshStartupTimer) clearTimeout(priceRefreshStartupTimer);
  app.log.info({ signal }, "Tancant API");
  await priceProvider?.close?.();
  await app.close();
  sqlite.close();
  process.exit(0);
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

try {
  await app.listen({ port: config.port, host: config.host });
  app.log.info(
    {
      database: config.databasePath,
      barcodeProviders: providers.map((provider) => provider.name),
      metadataProviders: metadataProviders.map((provider) => provider.name),
      priceProvider: priceProvider?.name ?? null,
      titleCodeProvider: titleCodeProvider?.name ?? null,
    },
    "API a punt",
  );

  if (priceProvider) {
    const refreshQuotes = () => {
      const queued = pricing.refreshAllDue();
      if (queued > 0) {
        app.log.info({ quotes: queued }, "Cotitzacions pendents d'actualitzar en segon pla");
      }
    };
    const intervalHours = Number.isFinite(config.priceRefreshIntervalHours)
      ? Math.max(1, config.priceRefreshIntervalHours)
      : 24;
    // Check due (7-day TTL) quotes shortly after startup and periodically afterwards.
    priceRefreshStartupTimer = setTimeout(refreshQuotes, 5_000);
    priceRefreshStartupTimer.unref();
    priceRefreshTimer = setInterval(refreshQuotes, intervalHours * 60 * 60 * 1000);
    priceRefreshTimer.unref();
  }
} catch (error) {
  app.log.error(error);
  sqlite.close();
  process.exit(1);
}
