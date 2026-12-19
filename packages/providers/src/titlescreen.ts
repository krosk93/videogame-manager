import { canonicalizePlatform } from "./platforms";
import { formatTitleCode, normalizeTitleCode } from "./titleCode";
import { ProviderUnavailableError } from "./types";

export interface TitleCodeLookupResult {
  /** Compact normalized code, e.g. "SLES53044". */
  code: string;
  /** Display form, e.g. "SLES-53044". */
  displayCode: string;
  title: string;
  platform?: string;
  region?: string;
  releaseYear?: number | null;
  source: string;
  raw?: unknown;
}

export interface TitleCodeProvider {
  name: string;
  lookup(normalizedCode: string): Promise<TitleCodeLookupResult | null>;
}

export interface TitleScreenOptions {
  enabled?: boolean;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

interface TitleScreenDump {
  id?: number;
  name?: string;
  platform?: string;
  region?: string;
  serial?: string;
}

interface TitleScreenRelease {
  id?: string;
  platform?: string;
  region?: string;
  title?: string;
  year?: string | number;
}

interface TitleScreenMatch {
  basis?: string;
  dump?: TitleScreenDump;
  releases?: TitleScreenRelease[];
  work?: { id?: string; title?: string };
}

interface TitleScreenResponse {
  matches?: TitleScreenMatch[];
}

const PLATFORM_NAMES: Record<string, string> = {
  ps1: "PlayStation",
  ps2: "PlayStation 2",
  ps3: "PlayStation 3",
  ps4: "PlayStation 4",
  ps5: "PlayStation 5",
  psp: "PSP",
  psvita: "PlayStation Vita",
  psv: "PlayStation Vita",
  nes: "Nintendo Entertainment System",
  snes: "Super Nintendo Entertainment System",
  n64: "Nintendo 64",
  gc: "Nintendo GameCube",
  gamecube: "Nintendo GameCube",
  wii: "Wii",
  wiiu: "Wii U",
  gb: "Nintendo Game Boy",
  gbc: "Nintendo Game Boy Color",
  gba: "Nintendo Game Boy Advance",
  nds: "Nintendo DS",
  "3ds": "Nintendo 3DS",
  switch: "Nintendo Switch",
  genesis: "Sega Genesis",
  megadrive: "Sega Genesis",
  segacd: "Sega CD",
  saturn: "Sega Saturn",
  dreamcast: "Sega Dreamcast",
  sms: "Sega Master System",
  gamegear: "Sega Game Gear",
  tg16: "NEC TurboGrafx-16",
  pce: "NEC TurboGrafx-16",
  neogeo: "SNK Neo Geo AES",
  neogeocd: "SNK Neo Geo CD",
  "3do": "3DO Interactive Multiplayer",
  jaguar: "Atari Jaguar",
  cdi: "Philips CD-i",
};

const REGION_NAMES: Record<string, string> = {
  EU: "PAL EU",
  AU: "PAL AU",
  US: "US",
  JP: "JP",
  KR: "KR",
  ASIA: "Asia",
  BR: "BR",
  WORLD: "World",
};

export function mapTitleScreenPlatform(id: string | undefined): string | undefined {
  if (!id) return undefined;
  const key = id.trim().toLowerCase();
  return canonicalizePlatform(PLATFORM_NAMES[key] ?? id) ?? undefined;
}

function mapRegion(code: string | undefined): string | undefined {
  if (!code) return undefined;
  const key = code.trim().toUpperCase();
  return REGION_NAMES[key] ?? code.trim();
}

/**
 * Title Screen (https://titlescreen.org) is a free, key-less JSON API backed by
 * community disc databases (Redump, No-Intro, TOSEC, …). It resolves publisher
 * serials/title codes such as SLES-53044 to a game, platform and region.
 * Results must be cached locally (it asks consumers to avoid walking the API).
 */
export function createTitleScreenProvider(options: TitleScreenOptions = {}): TitleCodeProvider {
  const fetchImpl = options.fetchImpl ?? fetch;
  const baseUrl = (options.baseUrl ?? "https://titlescreen.org/api/v1").replace(/\/$/, "");
  const timeoutMs = options.timeoutMs ?? 6_000;

  return {
    name: "titlescreen",
    async lookup(normalizedCode: string): Promise<TitleCodeLookupResult | null> {
      if (options.enabled === false) return null;
      const code = normalizeTitleCode(normalizedCode);
      if (!code) return null;

      let response: Response;
      try {
        response = await fetchImpl(`${baseUrl}/lookup?serial=${encodeURIComponent(code)}`, {
          headers: { Accept: "application/json", "User-Agent": "videogames-manager/0.1" },
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        throw new ProviderUnavailableError("Title Screen no respon", { cause: error });
      }

      if (response.status === 404) return null;
      if (!response.ok) {
        throw new ProviderUnavailableError(`Title Screen: HTTP ${response.status}`);
      }

      let payload: TitleScreenResponse;
      try {
        payload = (await response.json()) as TitleScreenResponse;
      } catch (error) {
        throw new ProviderUnavailableError("Title Screen: resposta no JSON", { cause: error });
      }

      const match = payload.matches?.[0];
      if (!match) return null;

      const title =
        match.work?.title?.trim() ||
        match.releases?.[0]?.title?.trim() ||
        match.dump?.name?.trim();
      if (!title) return null;

      const releases = match.releases ?? [];
      const release =
        releases.find((item) => item.region?.toUpperCase() === "EU") ?? releases[0];
      const platform = mapTitleScreenPlatform(release?.platform ?? match.dump?.platform);
      const region = mapRegion(release?.region ?? match.dump?.region);
      const yearValue =
        typeof release?.year === "number"
          ? release.year
          : Number.parseInt(String(release?.year ?? "").slice(0, 4), 10);
      const releaseYear = Number.isFinite(yearValue) ? yearValue : null;

      return {
        code,
        displayCode: formatTitleCode(code),
        title,
        platform,
        region,
        releaseYear,
        source: "titlescreen",
        raw: payload,
      };
    },
  };
}
