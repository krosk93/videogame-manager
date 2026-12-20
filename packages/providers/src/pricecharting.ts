import { canonicalizePlatform } from "./platforms";
import {
  ProviderUnavailableError,
  type GamePriceLookupInput,
  type GamePriceProvider,
  type GamePriceQuote,
} from "./types";

export interface PriceChartingOptions {
  token?: string;
  enabled?: boolean;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** PriceCharting allows at most 1 API call per second. */
  minIntervalMs?: number;
}

interface PriceChartingProductSummary {
  id?: string;
  "product-name"?: string;
  "console-name"?: string;
}

interface PriceChartingProduct extends PriceChartingProductSummary {
  status?: string;
  "loose-price"?: number;
  "cib-price"?: number;
  "new-price"?: number;
  "release-date"?: string;
}

interface PriceChartingSearchResponse {
  status?: string;
  products?: PriceChartingProductSummary[];
}

const DEFAULT_BASE_URL = "https://www.pricecharting.com";
const DEFAULT_MIN_INTERVAL_MS = 1_100;

function priceCents(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.round(value)
    : null;
}

function normalizeTitle(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function consoleBaseAndPrefix(consoleName: string): { base: string; prefix: string } {
  const trimmed = consoleName.trim();
  const match = /^(PAL|JP|NTSC|USA)\s+(.+)$/i.exec(trimmed);
  const prefix = match ? match[1]!.toUpperCase() : "";
  const baseName = match ? match[2]! : trimmed;
  return {
    base: canonicalizePlatform(baseName) ?? baseName,
    prefix,
  };
}

function looseKey(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

function regionPreference(region: string | null | undefined): "PAL" | "JP" | "US" | null {
  if (!region) return null;
  const value = region.toUpperCase();
  if (value.includes("PAL")) return "PAL";
  if (value === "JP" || value.includes("JAPAN") || value.includes("NTSC JP")) return "JP";
  if (value.includes("US") || value.includes("CA") || value.includes("NTSC")) return "US";
  return null;
}

function consoleMatchesPlatform(consoleName: string, platform: string): boolean {
  const consoleInfo = consoleBaseAndPrefix(consoleName);
  const target = canonicalizePlatform(platform) ?? platform;
  return looseKey(consoleInfo.base) === looseKey(target);
}

export interface PriceChartingMatchCandidate {
  id?: string;
  productName?: string;
  consoleName?: string;
}

/** Scores a PriceCharting candidate against a game/platform/region lookup. */
export function scorePriceChartingCandidate(
  candidate: PriceChartingMatchCandidate,
  input: GamePriceLookupInput,
): number | null {
  if (!candidate.id || !candidate.productName || !candidate.consoleName) return null;
  if (!consoleMatchesPlatform(candidate.consoleName, input.platform)) return null;

  const candidateTitle = normalizeTitle(candidate.productName);
  const targetTitle = normalizeTitle(input.title);
  if (!candidateTitle || !targetTitle) return null;

  let titleScore = 0;
  if (candidateTitle === targetTitle) titleScore = 3;
  else if (candidateTitle.startsWith(targetTitle) || candidateTitle.includes(targetTitle)) {
    titleScore = 2;
  } else if (targetTitle.includes(candidateTitle)) {
    titleScore = 1;
  }
  if (titleScore === 0) return null;

  const preference = regionPreference(input.region);
  const { prefix } = consoleBaseAndPrefix(candidate.consoleName);
  let regionScore = 0;
  if (preference === "PAL") regionScore = prefix === "PAL" ? 2 : 0;
  else if (preference === "JP") regionScore = prefix === "JP" ? 2 : 0;
  else if (preference === "US") regionScore = prefix === "" ? 1 : 0;
  else regionScore = prefix === "" ? 1 : 0;

  return titleScore * 10 + regionScore;
}

function candidateScore(
  candidate: PriceChartingProductSummary,
  input: GamePriceLookupInput,
): number | null {
  return scorePriceChartingCandidate(
    {
      id: candidate.id ? String(candidate.id) : undefined,
      productName: candidate["product-name"],
      consoleName: candidate["console-name"],
    },
    input,
  );
}

/**
 * Official PriceCharting API client (requires a PriceCharting subscription token).
 * API limits: 1 request/second, current prices only (no history).
 * Products expose loose / complete-in-box / new prices in USD cents.
 */
export function createPriceChartingProvider(options: PriceChartingOptions = {}): GamePriceProvider {
  const fetchImpl = options.fetchImpl ?? fetch;
  const baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/$/, "");
  const token = options.token?.trim();
  const timeoutMs = options.timeoutMs ?? 8_000;
  const minIntervalMs = options.minIntervalMs ?? DEFAULT_MIN_INTERVAL_MS;
  let nextRequestAt = 0;

  function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function requestJson(query: string): Promise<unknown | null> {
    if (options.enabled === false || !token) return null;

    const now = Date.now();
    const waitMs = nextRequestAt - now;
    if (waitMs > 0) await sleep(waitMs);
    nextRequestAt = Date.now() + minIntervalMs;

    let response: Response;
    try {
      response = await fetchImpl(`${baseUrl}/api/${query}`, {
        headers: { Accept: "application/json", "User-Agent": "videogames-manager/0.1" },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw new ProviderUnavailableError("PriceCharting no respon", { cause: error });
    }

    if (response.status === 404) return null;
    if (response.status === 429) {
      throw new ProviderUnavailableError("PriceCharting: límit de peticions assolit (429)");
    }
    if (!response.ok) {
      throw new ProviderUnavailableError(`PriceCharting: HTTP ${response.status}`);
    }

    try {
      return await response.json();
    } catch (error) {
      throw new ProviderUnavailableError("PriceCharting: resposta no JSON", { cause: error });
    }
  }

  async function productByParam(params: URLSearchParams): Promise<GamePriceQuote | null> {
    params.set("t", token!);
    const payload = (await requestJson(`product?${params.toString()}`)) as
      | PriceChartingProduct
      | null;
    if (!payload || payload.status !== "success") return null;

    const id = payload.id ? String(payload.id) : "";
    const productName = payload["product-name"]?.trim();
    const consoleName = payload["console-name"]?.trim();
    if (!id || !productName || !consoleName) return null;

    const quote: GamePriceQuote = {
      source: "pricecharting",
      productId: id,
      productName,
      consoleName,
      loosePriceCents: priceCents(payload["loose-price"]),
      cibPriceCents: priceCents(payload["cib-price"]),
      newPriceCents: priceCents(payload["new-price"]),
      currency: "USD",
      raw: payload,
    };
    if (
      quote.loosePriceCents === null &&
      quote.cibPriceCents === null &&
      quote.newPriceCents === null
    ) {
      return null;
    }
    return quote;
  }

  async function searchProducts(query: string): Promise<PriceChartingProductSummary[]> {
    const params = new URLSearchParams({ t: token!, q: query });
    const payload = (await requestJson(`products?${params.toString()}`)) as
      | PriceChartingSearchResponse
      | null;
    if (!payload || payload.status !== "success" || !Array.isArray(payload.products)) return [];
    return payload.products;
  }

  return {
    name: "pricecharting",
    async lookup(input: GamePriceLookupInput): Promise<GamePriceQuote | null> {
      if (options.enabled === false || !token) return null;

      if (input.upc?.trim()) {
        const byUpc = await productByParam(new URLSearchParams({ upc: input.upc.trim() }));
        if (byUpc) return byUpc;
      }

      const platform = canonicalizePlatform(input.platform) ?? input.platform;
      const candidates = await searchProducts(`${input.title} ${platform}`);
      const ranked = candidates
        .map((candidate) => ({
          candidate,
          score: candidateScore(candidate, { ...input, platform }),
        }))
        .filter((entry): entry is { candidate: PriceChartingProductSummary; score: number } =>
          entry.score !== null,
        )
        .sort((a, b) => b.score - a.score);

      const best = ranked[0]?.candidate;
      if (!best?.id) return null;
      return productByParam(new URLSearchParams({ id: String(best.id) }));
    },
  };
}
