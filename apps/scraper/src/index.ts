import type { PriceTarget } from "@vgm/price-store";
import { config } from "./config";
import { buildPriceProvider } from "./providers";
import {
  ensureQuotesConfigured,
  markQuotesDisabled,
  runPriceCycle,
} from "./worker";

const provider = buildPriceProvider();
const failedUntil = new Map<string, number>();
let running = false;
let stopping = false;

async function fetchTargets(): Promise<PriceTarget[]> {
  const response = await fetch(`${config.apiBaseUrl}/internal/price-targets`, {
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${config.priceInternalToken}`,
    },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    throw new Error(`API HTTP ${response.status}`);
  }
  const payload = (await response.json()) as { targets?: unknown };
  return Array.isArray(payload.targets) ? (payload.targets as PriceTarget[]) : [];
}

async function tick(): Promise<void> {
  if (running || stopping || !provider) return;
  running = true;
  try {
    const targets = await fetchTargets();
    const result = await runPriceCycle({
      targets,
      quotesFile: config.quotesFile,
      provider,
      refreshDays: config.refreshDays,
      failureBackoffMs: config.failureBackoffMinutes * 60 * 1000,
      failedUntil,
      onProgress: (event) => {
        if (event.error) {
          console.error(
            `[scraper] error ${event.target.title} (${event.target.platform}): ${
              event.error instanceof Error ? event.error.message : String(event.error)
            }`,
          );
        } else if (event.quote) {
          console.log(
            `[scraper] ${event.quote.status} ${event.target.title} (${event.target.platform}, ${
              event.target.regionKey || "US/any"
            }) ${event.quote.cibPriceCents ?? "-"}c`,
          );
        }
      },
    });
    if (result.updated > 0 || result.failed > 0) {
      console.log(
        `[scraper] cicle: ${result.updated} actualitzats, ${result.failed} errors, ${result.skipped} vigents de ${result.targetCount}`,
      );
    }
  } catch (error) {
    console.error(
      `[scraper] no s'han pogut obtenir els objectius de l'API: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  } finally {
    running = false;
  }
}

async function shutdown(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  clearInterval(timer);
  console.log(`[scraper] ${signal}: tancant`);
  await provider?.close?.();
  process.exit(0);
}

let timer: NodeJS.Timeout | undefined;

if (!provider) {
  markQuotesDisabled(config.quotesFile);
  console.warn(
    "[scraper] proveïdor de preus desactivat: cal Chrome/Chromium o PRICECHARTING_TOKEN",
  );
  timer = setInterval(() => {}, 60_000);
} else {
  ensureQuotesConfigured(config.quotesFile, provider.name);
  console.log(
    `[scraper] actiu (${provider.name}) · API ${config.apiBaseUrl} · quotes ${config.quotesFile}`,
  );
  void tick();
  const pollSeconds = Number.isFinite(config.scraperPollSeconds)
    ? Math.max(5, config.scraperPollSeconds)
    : 30;
  timer = setInterval(() => void tick(), pollSeconds * 1000);
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
