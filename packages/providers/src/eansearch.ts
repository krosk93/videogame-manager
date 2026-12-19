import { gtinToUpcItemDbCode, inferPlatformFromTitle, type NormalizedCode } from "./normalize";
import { ProviderUnavailableError, type BarcodeProvider, type ProviderResult } from "./types";

export interface EanSearchOptions {
  token?: string;
  enabled?: boolean;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

interface EanSearchItem {
  ean?: string;
  name?: string;
  categoryName?: string;
  issuingCountry?: string;
}

type EanSearchResponse = EanSearchItem[] | { productlist?: EanSearchItem[]; error?: string };

const DEFAULT_BASE_URL = "https://api.ean-search.org/api";

/**
 * EAN-Search general barcode database (1.3B products).
 * Requires a token; docs: GET /api?token=...&op=barcode-lookup&format=json&ean=...
 */
export function createEanSearchProvider(options: EanSearchOptions = {}): BarcodeProvider {
  const fetchImpl = options.fetchImpl ?? fetch;
  const baseUrl = options.baseUrl ?? DEFAULT_BASE_URL;
  const token = options.token?.trim();
  const timeoutMs = options.timeoutMs ?? 6_000;

  return {
    name: "ean-search",
    async lookup(normalized: NormalizedCode): Promise<ProviderResult | null> {
      if (options.enabled === false || !token) return null;

      const code = gtinToUpcItemDbCode(normalized);
      const params = new URLSearchParams({
        token,
        op: "barcode-lookup",
        format: "json",
        [code.length === 12 ? "upc" : "ean"]: code,
      });

      let response: Response;
      try {
        response = await fetchImpl(`${baseUrl}?${params.toString()}`, {
          headers: { Accept: "application/json" },
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        throw new ProviderUnavailableError("EAN-Search no respon", { cause: error });
      }

      if (response.status === 404) return null;
      if (!response.ok) {
        // 401 invalid token, 402 quota exhausted, 429 too many requests, 5xx server error.
        throw new ProviderUnavailableError(`EAN-Search: HTTP ${response.status}`);
      }

      let payload: EanSearchResponse;
      try {
        payload = (await response.json()) as EanSearchResponse;
      } catch (error) {
        throw new ProviderUnavailableError("EAN-Search: resposta no JSON", { cause: error });
      }

      let item: EanSearchItem | undefined;
      if (Array.isArray(payload)) {
        item = payload[0];
      } else if (payload && Array.isArray(payload.productlist)) {
        item = payload.productlist[0];
      } else if (payload && typeof (payload as EanSearchItem).name === "string") {
        item = payload as EanSearchItem;
      } else if (payload && typeof payload.error === "string") {
        throw new ProviderUnavailableError(`EAN-Search: ${payload.error}`);
      }

      const rawName = item?.name;
      if (typeof rawName !== "string" || !rawName.trim()) return null;

      const title = rawName.trim();
      return {
        title,
        platform: inferPlatformFromTitle(title),
        source: "ean-search",
        confidence: 50,
        raw: payload,
      };
    },
  };
}
