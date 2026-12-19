import { inferPlatformFromTitle, type NormalizedCode } from "./normalize";
import { ProviderUnavailableError, type BarcodeProvider, type ProviderResult } from "./types";

export interface BarcodeLookupOptions {
  apiKey?: string;
  enabled?: boolean;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

interface BarcodeLookupProduct {
  title?: string;
  brand?: string;
  manufacturer?: string;
  category?: string;
  description?: string;
  images?: string[];
  format?: string;
  release_date?: string;
}

interface BarcodeLookupResponse {
  products?: BarcodeLookupProduct[];
}

const DEFAULT_BASE_URL = "https://api.barcodelookup.com/v3/products";

/**
 * Barcode Lookup v3 general product database. Requires an API key.
 * GET /v3/products?barcode=...&key=...
 */
export function createBarcodeLookupProvider(
  options: BarcodeLookupOptions = {},
): BarcodeProvider {
  const fetchImpl = options.fetchImpl ?? fetch;
  const baseUrl = options.baseUrl ?? DEFAULT_BASE_URL;
  const apiKey = options.apiKey?.trim();
  const timeoutMs = options.timeoutMs ?? 6_000;

  return {
    name: "barcodelookup",
    async lookup(normalized: NormalizedCode): Promise<ProviderResult | null> {
      if (options.enabled === false || !apiKey) return null;

      const params = new URLSearchParams({ barcode: normalized.code, key: apiKey });
      let response: Response;
      try {
        response = await fetchImpl(`${baseUrl}?${params.toString()}`, {
          headers: { Accept: "application/json" },
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        throw new ProviderUnavailableError("Barcode Lookup no respon", { cause: error });
      }

      if (response.status === 404) return null;
      if (!response.ok) {
        throw new ProviderUnavailableError(`Barcode Lookup: HTTP ${response.status}`);
      }

      let payload: BarcodeLookupResponse;
      try {
        payload = (await response.json()) as BarcodeLookupResponse;
      } catch (error) {
        throw new ProviderUnavailableError("Barcode Lookup: resposta no JSON", { cause: error });
      }

      const product = payload.products?.[0];
      const title = product?.title?.trim();
      if (!product || !title) return null;

      return {
        title,
        platform: inferPlatformFromTitle(title),
        brand: product.brand?.trim() || product.manufacturer?.trim() || undefined,
        description: product.description?.trim() || undefined,
        source: "barcodelookup",
        confidence: 55,
        raw: product,
      };
    },
  };
}
