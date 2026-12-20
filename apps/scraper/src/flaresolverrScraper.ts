import * as cheerio from "cheerio";
import {
  canonicalizePlatform,
  ProviderUnavailableError,
  scorePriceChartingCandidate,
  type GamePriceLookupInput,
  type GamePriceProvider,
  type GamePriceQuote,
} from "@vgm/providers";
import { parsePriceCents } from "./pricechartingScraper";

export interface FlareSolverrScraperOptions {
  /** FlareSolverr v3/v4 endpoint, e.g. http://flaresolverr:8191/v1 */
  solverUrl: string;
  /** Reused FlareSolverr browser session name. */
  session?: string;
  /** Cloudflare challenge timeout passed as maxTimeout. Default 60 s. */
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface ScrapedPriceRow {
  id: string;
  productName: string;
  consoleName: string;
  usedText: string;
  cibText: string;
  newText: string;
  url: string;
}

interface FlareSolverrResponse {
  status?: string;
  message?: string;
  session?: string;
  solution?: {
    url?: string;
    status?: number;
    response?: string;
  };
}

/** Extracts PriceCharting search table rows from a solved HTML page. */
export function parseFlareSolverrRows(html: string): ScrapedPriceRow[] {
  const $ = cheerio.load(html);
  const rows: ScrapedPriceRow[] = [];

  $("table tr").each((_, element) => {
    const row = $(element);
    const titleCell = row.find("td.title").first();
    if (!titleCell.length) return;

    const titleLink = titleCell.find("a").first();
    const imageLink = row.find("td.image a").first();
    const consoleCell = row.find("td.console").first();
    const cleanText = (value: string) => value.replace(/\s+/g, " ").trim();
    const priceText = (className: string) =>
      cleanText(row.find(`td.${className}`).first().text());

    rows.push({
      id: titleLink.attr("title") || imageLink.attr("title") || "",
      productName: cleanText(titleLink.text()) || cleanText(titleCell.text()),
      consoleName: cleanText(consoleCell.text()),
      usedText: priceText("used_price"),
      cibText: priceText("cib_price"),
      newText: priceText("new_price"),
      url: titleLink.attr("href") || "",
    });
  });

  return rows;
}

function quoteFromRow(row: ScrapedPriceRow, scrapedUrl: string): GamePriceQuote | null {
  const loosePriceCents = parsePriceCents(row.usedText);
  const cibPriceCents = parsePriceCents(row.cibText);
  const newPriceCents = parsePriceCents(row.newText);
  if (loosePriceCents === null && cibPriceCents === null && newPriceCents === null) {
    return null;
  }
  return {
    source: "pricecharting",
    productId: /^\d+$/.test(row.id) ? row.id : row.url || row.id,
    productName: row.productName,
    consoleName: row.consoleName,
    loosePriceCents,
    cibPriceCents,
    newPriceCents,
    currency: "USD",
    raw: {
      scraped: true,
      via: "flaresolverr",
      scrapedUrl,
      productUrl: row.url || null,
      prices: {
        used: row.usedText,
        cib: row.cibText,
        new: row.newText,
      },
    },
  };
}

/**
 * Uses a FlareSolverr service (Selenium + undetected-chromedriver behind HTTP)
 * to solve Cloudflare's challenge and returns the rendered PriceCharting page.
 * A reusable browser session is created lazily and destroyed on close.
 */
export function createFlareSolverrPriceProvider(
  options: FlareSolverrScraperOptions,
): GamePriceProvider {
  const fetchImpl = options.fetchImpl ?? fetch;
  const solverUrl = options.solverUrl.replace(/\/$/, "");
  const sessionId = options.session?.trim() || "vgm-scraper";
  const timeoutMs = options.timeoutMs ?? 60_000;
  let sessionReady = false;
  let sessionPromise: Promise<void> | null = null;

  function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function post(command: Record<string, unknown>): Promise<FlareSolverrResponse> {
    let response: Response;
    try {
      response = await fetchImpl(solverUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(command),
        signal: AbortSignal.timeout(timeoutMs + 15_000),
      });
    } catch (error) {
      throw new ProviderUnavailableError("FlareSolverr no respon", { cause: error });
    }
    if (!response.ok) {
      throw new ProviderUnavailableError(`FlareSolverr: HTTP ${response.status}`);
    }
    try {
      return (await response.json()) as FlareSolverrResponse;
    } catch (error) {
      throw new ProviderUnavailableError("FlareSolverr: resposta no JSON", { cause: error });
    }
  }

  async function destroySession(): Promise<void> {
    sessionReady = false;
    try {
      await post({ cmd: "sessions.destroy", session: sessionId });
    } catch {
      // Best effort.
    }
  }

  async function createSession(): Promise<void> {
    try {
      const payload = await post({ cmd: "sessions.create", session: sessionId });
      if (payload.status !== "ok") {
        throw new ProviderUnavailableError(
          `FlareSolverr: ${payload.message ?? "no s'ha pogut crear la sessió"}`,
        );
      }
    } catch (error) {
      // A stale session with the same name may survive a scraper restart.
      try {
        await post({ cmd: "sessions.destroy", session: sessionId });
        const retry = await post({ cmd: "sessions.create", session: sessionId });
        if (retry.status === "ok") {
          sessionReady = true;
          return;
        }
      } catch {
        // Fall through to the original error.
      }
      throw error;
    }
    sessionReady = true;
  }

  async function ensureSession(): Promise<void> {
    if (sessionReady) return;
    if (!sessionPromise) {
      sessionPromise = createSession().finally(() => {
        sessionPromise = null;
      });
    }
    await sessionPromise;
  }

  async function requestPage(url: string): Promise<{ html: string; url: string }> {
    let lastError: unknown = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await ensureSession();
        const payload = await post({
          cmd: "request.get",
          url,
          session: sessionId,
          maxTimeout: timeoutMs,
        });
        const html = payload.solution?.response;
        if (payload.status !== "ok" || !html) {
          throw new ProviderUnavailableError(
            `FlareSolverr: ${payload.message ?? "resposta buida"}`,
          );
        }
        if (/<title>\s*Just a moment\.\.\./i.test(html)) {
          throw new ProviderUnavailableError("FlareSolverr: repte Cloudflare no resolt");
        }
        return { html, url: payload.solution?.url ?? url };
      } catch (error) {
        lastError = error;
        sessionReady = false;
        await destroySession();
        if (attempt === 0) await sleep(1_000);
      }
    }
    if (lastError instanceof ProviderUnavailableError) throw lastError;
    throw new ProviderUnavailableError("FlareSolverr no ha pogut carregar la pàgina", {
      cause: lastError,
    });
  }

  return {
    name: "pricecharting",

    async lookup(input: GamePriceLookupInput): Promise<GamePriceQuote | null> {
      const platform = canonicalizePlatform(input.platform) ?? input.platform;
      const query = `${input.title} ${platform}`.trim();
      const url =
        `https://www.pricecharting.com/search-products?q=${encodeURIComponent(query)}&type=prices`;
      const page = await requestPage(url);
      const rows = parseFlareSolverrRows(page.html);

      const ranked = rows
        .map((row) => ({
          row,
          score: scorePriceChartingCandidate(
            {
              id: row.id || row.url,
              productName: row.productName,
              consoleName: row.consoleName,
            },
            { ...input, platform },
          ),
        }))
        .filter((entry): entry is { row: ScrapedPriceRow; score: number } => entry.score !== null)
        .sort((a, b) => b.score - a.score);

      for (const entry of ranked) {
        const quote = quoteFromRow(entry.row, page.url);
        if (quote) return quote;
      }
      return null;
    },

    async close(): Promise<void> {
      await destroySession();
    },
  };
}
