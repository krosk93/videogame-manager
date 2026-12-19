import { inferPlatformFromTitle, type NormalizedCode } from "./normalize";
import { canonicalizePlatform } from "./platforms";
import { ProviderUnavailableError, type BarcodeProvider, type ProviderResult } from "./types";

export interface BarcodeReportOptions {
  apiKey?: string;
  enabled?: boolean;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

interface BarcodeReportProduct {
  title?: string | null;
  brand?: string | null;
  category?: string | null;
  description?: string | null;
  image_url?: string | null;
}

interface BarcodeReportMedia {
  kind?: string | null;
  title?: string | null;
  format?: string | null;
  platform?: string | null;
  region?: string | null;
  year?: number | null;
}

interface BarcodeReportResponse {
  found?: boolean;
  code?: string;
  error?: string;
  product?: BarcodeReportProduct | null;
  media?: BarcodeReportMedia | null;
}

const DEFAULT_BASE_URL = "https://barcodereport.com";

/**
 * General product database with a v2 REST API and game-aware `media` fields.
 * Free plan: 100 found lookups/month, 60 req/min. Requires an API key.
 */
export function createBarcodeReportProvider(options: BarcodeReportOptions = {}): BarcodeProvider {
  const fetchImpl = options.fetchImpl ?? fetch;
  const baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/$/, "");
  const apiKey = options.apiKey?.trim();
  const timeoutMs = options.timeoutMs ?? 6_000;

  return {
    name: "barcodereport",
    async lookup(normalized: NormalizedCode): Promise<ProviderResult | null> {
      if (options.enabled === false || !apiKey) return null;

      const url = `${baseUrl}/api/v2/products/${encodeURIComponent(normalized.code)}`;
      let response: Response;
      try {
        response = await fetchImpl(url, {
          headers: { Accept: "application/json", "X-API-Key": apiKey },
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        throw new ProviderUnavailableError("Barcode Report no respon", { cause: error });
      }

      if (response.status === 404) return null;
      if (!response.ok) {
        throw new ProviderUnavailableError(`Barcode Report: HTTP ${response.status}`);
      }

      let payload: BarcodeReportResponse;
      try {
        payload = (await response.json()) as BarcodeReportResponse;
      } catch (error) {
        throw new ProviderUnavailableError("Barcode Report: resposta no JSON", { cause: error });
      }

      if (payload.found === false) return null;
      const product = payload.product;
      if (!product?.title) return null;

      const media = payload.media ?? {};
      // Avoid turning a clear non-game media barcode (DVD/CD/book) into a game entry.
      const kind = typeof media.kind === "string" ? media.kind.toLowerCase() : "";
      if (kind === "video" || kind === "music" || kind === "book" || kind === "audiobook") {
        return null;
      }

      const title = product.title.trim();
      const platform = canonicalizePlatform(
        (typeof media.platform === "string" && media.platform.trim()) ||
          inferPlatformFromTitle(title),
      ) ?? undefined;
      const gameName =
        typeof media.title === "string" && media.title.trim() ? media.title.trim() : undefined;
      const region =
        typeof media.region === "string" && media.region.trim() ? media.region.trim() : undefined;

      return {
        title,
        gameName,
        platform,
        region,
        brand: product.brand ?? undefined,
        description: product.description ?? undefined,
        source: "barcodereport",
        confidence: 78,
        raw: payload,
      };
    },
  };
}
