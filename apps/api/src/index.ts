import type { FastifyRequest } from "fastify";
import { openDatabase, seedCatalog } from "@vgm/db";
import { buildApp } from "./app";
import { normalizeStoredPlatforms } from "./catalog";
import { config } from "./config";
import {
  buildBarcodeProviders,
  buildMetadataProviders,
  buildPlatformCatalog,
  buildTitleCodeProvider,
} from "./providers";

const { db, sqlite } = openDatabase(config.databasePath);
seedCatalog(db);
normalizeStoredPlatforms(db);

const providers = buildBarcodeProviders();
const metadataProviders = buildMetadataProviders();
const platformCatalog = buildPlatformCatalog();
const titleCodeProvider = buildTitleCodeProvider();

const app = buildApp({
  db,
  providers,
  metadataProviders,
  platformCatalog,
  priceQuotesFile: config.priceQuotesFile,
  priceInternalToken: config.priceInternalToken,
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

async function shutdown(signal: string) {
  app.log.info({ signal }, "Tancant API");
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
      titleCodeProvider: titleCodeProvider?.name ?? null,
      priceQuotesFile: config.priceQuotesFile,
    },
    "API a punt",
  );
} catch (error) {
  app.log.error(error);
  sqlite.close();
  process.exit(1);
}
