import { cleanGameTitleForSearch } from "./normalize";
import { canonicalizePlatforms } from "./platforms";
import {
  ProviderUnavailableError,
  type GameMetadata,
  type GameMetadataProvider,
  type GameMetadataSearchOptions,
} from "./types";

export interface IgdbOptions {
  clientId: string;
  clientSecret: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  baseUrl?: string;
  tokenUrl?: string;
}

interface IgdbCompany {
  developer?: boolean;
  publisher?: boolean;
  company?: { name?: string };
}

interface IgdbRawGame {
  id?: number;
  name?: string;
  summary?: string;
  cover?: { image_id?: string };
  first_release_date?: number;
  genres?: Array<{ name?: string }>;
  involved_companies?: IgdbCompany[];
  platforms?: Array<{ name?: string }>;
}

interface TwitchTokenResponse {
  access_token?: string;
  expires_in?: number;
}

const DEFAULT_BASE_URL = "https://api.igdb.com/v4";
const DEFAULT_TOKEN_URL = "https://id.twitch.tv/oauth2/token";

const IGDB_FIELDS =
  "name,summary,cover.image_id,first_release_date,genres.name," +
  "involved_companies.company.name,involved_companies.developer,involved_companies.publisher,platforms.name";

function escapeApicalypse(value: string): string {
  return value
    .replace(/[\r\n]+/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"');
}

function coverUrlFromImageId(imageId: string | undefined): string | null {
  if (!imageId) return null;
  return `https://images.igdb.com/igdb/image/upload/t_cover_big/${imageId}.jpg`;
}

function mapRawGame(raw: IgdbRawGame): GameMetadata | null {
  if (typeof raw.id !== "number" || typeof raw.name !== "string" || !raw.name.trim()) return null;

  const companies = raw.involved_companies ?? [];
  const developer =
    companies.find((company) => company.developer)?.company?.name?.trim() || null;
  const publisher =
    companies.find((company) => company.publisher)?.company?.name?.trim() || null;

  const genres = (raw.genres ?? [])
    .map((genre) => genre.name?.trim())
    .filter((name): name is string => Boolean(name));
  const platforms = canonicalizePlatforms(
    (raw.platforms ?? []).map((platform) => platform.name),
  );

  const releaseDate =
    typeof raw.first_release_date === "number"
      ? new Date(raw.first_release_date * 1000).toISOString().slice(0, 10)
      : null;

  return {
    source: "igdb",
    externalId: String(raw.id),
    name: raw.name.trim(),
    summary: raw.summary?.trim() || null,
    coverUrl: coverUrlFromImageId(raw.cover?.image_id),
    releaseDate,
    developer,
    publisher,
    genres,
    platforms,
  };
}

export function createIgdbClient(options: IgdbOptions): GameMetadataProvider {
  const fetchImpl = options.fetchImpl ?? fetch;
  const baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/$/, "");
  const tokenUrl = options.tokenUrl ?? DEFAULT_TOKEN_URL;
  const timeoutMs = options.timeoutMs ?? 6_000;

  let tokenCache: { token: string; expiresAt: number } | null = null;
  let tokenRequest: Promise<string> | null = null;

  async function fetchToken(): Promise<string> {
    const params = new URLSearchParams({
      client_id: options.clientId,
      client_secret: options.clientSecret,
      grant_type: "client_credentials",
    });

    let response: Response;
    try {
      response = await fetchImpl(`${tokenUrl}?${params.toString()}`, {
        method: "POST",
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw new ProviderUnavailableError("IGDB: no s'ha pogut contactar amb Twitch OAuth", {
        cause: error,
      });
    }

    if (!response.ok) {
      throw new ProviderUnavailableError(`IGDB: Twitch OAuth HTTP ${response.status}`);
    }

    let payload: TwitchTokenResponse;
    try {
      payload = (await response.json()) as TwitchTokenResponse;
    } catch (error) {
      throw new ProviderUnavailableError("IGDB: resposta OAuth no JSON", { cause: error });
    }
    if (!payload.access_token) {
      throw new ProviderUnavailableError("IGDB: Twitch OAuth no ha retornat cap token");
    }

    const ttlSeconds = Math.max(30, (payload.expires_in ?? 3_600) - 60);
    tokenCache = { token: payload.access_token, expiresAt: Date.now() + ttlSeconds * 1000 };
    return payload.access_token;
  }

  async function getToken(): Promise<string> {
    if (tokenCache && tokenCache.expiresAt > Date.now()) return tokenCache.token;
    if (!tokenRequest) {
      tokenRequest = fetchToken().finally(() => {
        tokenRequest = null;
      });
    }
    return tokenRequest;
  }

  async function postGames(body: string, token: string): Promise<Response> {
    try {
      return await fetchImpl(`${baseUrl}/games`, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "text/plain",
          "Client-ID": options.clientId,
          Authorization: `Bearer ${token}`,
        },
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw new ProviderUnavailableError("IGDB no respon", { cause: error });
    }
  }

  return {
    name: "igdb",
    async searchGames(
      query: string,
      searchOptions: GameMetadataSearchOptions = {},
    ): Promise<GameMetadata[]> {
      const cleaned = cleanGameTitleForSearch(query);
      if (!cleaned) return [];
      const limit = searchOptions.limit ?? 5;
      const safeLimit = Math.min(50, Math.max(1, Math.trunc(limit)));

      const body =
        `search "${escapeApicalypse(cleaned)}"; ` +
        `fields ${IGDB_FIELDS}; ` +
        `where version_parent = null; ` +
        `limit ${safeLimit};`;

      let token = await getToken();
      let response = await postGames(body, token);
      if (response.status === 401) {
        // Token may have been invalidated early; refresh once.
        tokenCache = null;
        token = await getToken();
        response = await postGames(body, token);
      }

      if (response.status === 429) {
        throw new ProviderUnavailableError("IGDB: límit de peticions assolit (429)");
      }
      if (!response.ok) {
        throw new ProviderUnavailableError(`IGDB: HTTP ${response.status}`);
      }

      let payload: unknown;
      try {
        payload = await response.json();
      } catch (error) {
        throw new ProviderUnavailableError("IGDB: resposta no JSON", { cause: error });
      }
      if (!Array.isArray(payload)) return [];

      return payload
        .map((item) => mapRawGame(item as IgdbRawGame))
        .filter((game): game is GameMetadata => game !== null);
    },
  };
}
