import type { NormalizedCode } from "./normalize";

export interface ProviderResult {
  /** Product/listing title, e.g. "Tekken 5 Platinum Ps2(sp)". */
  title: string;
  /** Optional cleaner title to use as the canonical game name. */
  gameName?: string;
  platform?: string;
  region?: string;
  edition?: string;
  brand?: string;
  description?: string;
  source: string;
  confidence: number;
  raw?: unknown;
}

export interface BarcodeProvider {
  name: string;
  lookup(normalized: NormalizedCode): Promise<ProviderResult | null>;
}

/**
 * Thrown when a provider could not answer (timeout, network, rate limit, 5xx).
 * The catalog service must NOT cache a negative result when this happens.
 */
export class ProviderUnavailableError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ProviderUnavailableError";
  }
}

/** Unified metadata result, independent of the source (LaunchBox, IGDB…). */
export interface GameMetadata {
  source: string;
  externalId: string;
  name: string;
  summary: string | null;
  coverUrl: string | null;
  releaseDate: string | null;
  developer: string | null;
  publisher: string | null;
  genres: string[];
  platforms: string[];
  esrb?: string | null;
}

export interface GameMetadataSearchOptions {
  platform?: string | null;
  limit?: number;
}

export interface GameMetadataProvider {
  name: string;
  searchGames(query: string, options?: GameMetadataSearchOptions): Promise<GameMetadata[]>;
}

export interface GamePriceLookupInput {
  title: string;
  platform: string;
  region?: string | null;
  /** Optional EAN/UPC for an exact product match. */
  upc?: string | null;
}

/** Price quote for one game on one platform (amounts in cents). */
export interface GamePriceQuote {
  source: string;
  productId: string;
  productName: string;
  consoleName: string;
  loosePriceCents: number | null;
  cibPriceCents: number | null;
  newPriceCents: number | null;
  currency: string;
  raw?: unknown;
}

export interface GamePriceProvider {
  name: string;
  lookup(input: GamePriceLookupInput): Promise<GamePriceQuote | null>;
  close?(): Promise<void>;
}
