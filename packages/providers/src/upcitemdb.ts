import { gtinToUpcItemDbCode, inferPlatformFromTitle, type NormalizedCode } from "./normalize";
import { ProviderUnavailableError, type BarcodeProvider, type ProviderResult } from "./types";

interface UpcItemDbItem {
  ean?: string;
  upc?: string;
  title?: string;
  description?: string;
  brand?: string;
  images?: string[];
  category?: string;
}

interface UpcItemDbResponse {
  code?: string;
  message?: string;
  total?: number;
  items?: UpcItemDbItem[];
}

export interface UpcItemDbOptions {
  /** Disable to avoid any external call. */
  enabled?: boolean;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

const DEFAULT_BASE_URL = "https://api.upcitemdb.com/prod/trial/lookup";

/**
 * Free fallback provider. Trial endpoint needs no API key, but allows ~100
 * requests/day and applies burst limits, so it must always sit behind the
 * local cache.
 */
export function createUpcItemDbProvider(options: UpcItemDbOptions = {}): BarcodeProvider {
  const fetchImpl = options.fetchImpl ?? fetch;
  const baseUrl = options.baseUrl ?? DEFAULT_BASE_URL;
  const timeoutMs = options.timeoutMs ?? 6_000;

  return {
    name: "upcitemdb",
    async lookup(normalized: NormalizedCode): Promise<ProviderResult | null> {
      if (options.enabled === false) return null;

      const query = gtinToUpcItemDbCode(normalized);
      let response: Response;
      try {
        response = await fetchImpl(`${baseUrl}?upc=${encodeURIComponent(query)}`, {
          headers: { Accept: "application/json", "User-Agent": "videogames-manager/0.1" },
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        throw new ProviderUnavailableError("UPCitemdb no respon", { cause: error });
      }

      if (response.status === 404) return null;
      if (response.status === 429) {
        throw new ProviderUnavailableError("UPCitemdb: límit de peticions assolit (429)");
      }
      if (!response.ok) {
        throw new ProviderUnavailableError(`UPCitemdb: HTTP ${response.status}`);
      }

      let payload: UpcItemDbResponse;
      try {
        payload = (await response.json()) as UpcItemDbResponse;
      } catch (error) {
        throw new ProviderUnavailableError("UPCitemdb: resposta no JSON", { cause: error });
      }

      if (payload.code && payload.code !== "OK") {
        if (payload.code === "TOO_MANY_REQUESTS" || payload.code === "TOO_FAST") {
          throw new ProviderUnavailableError(`UPCitemdb: ${payload.message ?? payload.code}`);
        }
        return null;
      }

      const item = payload.items?.[0];
      if (!item?.title) return null;

      const title = item.title.trim();
      return {
        title,
        platform: inferPlatformFromTitle(title),
        brand: item.brand,
        description: item.description,
        source: "upcitemdb",
        confidence: 60,
        raw: payload,
      };
    },
  };
}
