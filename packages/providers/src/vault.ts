import { inferPlatformFromTitle, type NormalizedCode } from "./normalize";
import { canonicalizePlatform } from "./platforms";
import { ProviderUnavailableError, type BarcodeProvider, type ProviderResult } from "./types";

export interface VaultOptions {
  apiKey?: string;
  enabled?: boolean;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

interface VaultGame {
  source?: string;
  id?: string | number;
  name?: string;
}

interface VaultResponse {
  barcode?: string;
  name?: string;
  region?: string;
  language?: string;
  games?: VaultGame[];
}

const DEFAULT_BASE_URL = "https://vault.games.directory";

const VAULT_SOURCE_PLATFORMS: Record<string, string> = {
  playstation: "PlayStation",
  xbox: "Xbox",
  steam: "PC",
  nintendo: "Nintendo",
};

/**
 * Game-specific barcode database (Vault by games.directory).
 * Free tier: 6 lookups/minute. Requires an API key (Bearer).
 */
export function createVaultProvider(options: VaultOptions = {}): BarcodeProvider {
  const fetchImpl = options.fetchImpl ?? fetch;
  const baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/$/, "");
  const apiKey = options.apiKey?.trim();
  const timeoutMs = options.timeoutMs ?? 6_000;

  return {
    name: "vault",
    async lookup(normalized: NormalizedCode): Promise<ProviderResult | null> {
      if (options.enabled === false || !apiKey) return null;

      const url = `${baseUrl}/api/v1/barcodes/${encodeURIComponent(normalized.code)}`;
      let response: Response;
      try {
        response = await fetchImpl(url, {
          headers: { Accept: "application/json", Authorization: `Bearer ${apiKey}` },
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        throw new ProviderUnavailableError("Vault no respon", { cause: error });
      }

      if (response.status === 404) return null;
      if (!response.ok) {
        throw new ProviderUnavailableError(`Vault: HTTP ${response.status}`);
      }

      let payload: VaultResponse;
      try {
        payload = (await response.json()) as VaultResponse;
      } catch (error) {
        throw new ProviderUnavailableError("Vault: resposta no JSON", { cause: error });
      }

      const gameFromList = payload.games?.find(
        (game) => typeof game.name === "string" && game.name.trim().length > 0,
      );
      const name = payload.name?.trim() || gameFromList?.name?.trim();
      if (!name) return null;

      let platform = inferPlatformFromTitle(name);
      if (!platform && payload.games) {
        const sources = new Set(
          payload.games
            .map((game) => game.source?.toLowerCase())
            .filter((source): source is string => Boolean(source)),
        );
        if (sources.size === 1) {
          const onlySource = [...sources][0];
          platform = onlySource ? VAULT_SOURCE_PLATFORMS[onlySource] : undefined;
        }
      }

      return {
        title: name,
        gameName: name,
        platform: canonicalizePlatform(platform) ?? undefined,
        region: payload.region?.trim() || undefined,
        source: "vault",
        confidence: 80,
        raw: payload,
      };
    },
  };
}
