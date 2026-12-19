/**
 * Title normalization shared by the LaunchBox importer and search provider.
 * Keeps Unicode letters/numbers, strips diacritics and punctuation, lowercases.
 */
export function normalizeTitle(value: string): string {
  const base = value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['’`]/g, "");
  const tokens = base.replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  return tokens || value.trim().toLowerCase();
}

const EDITION_SUFFIXES = [
  "greatest hits",
  "platinum",
  "standard edition",
  "deluxe edition",
  "collector s edition",
  "collectors edition",
  "limited edition",
  "special edition",
  "complete edition",
  "game of the year edition",
  "goty edition",
  "gold edition",
  "ultimate edition",
  "premium edition",
  "definitive edition",
  "enhanced edition",
];

/** Removes trailing edition labels ("Tekken 5 Platinum" → "tekken 5"). */
export function stripEditionSuffix(normalizedTitle: string): string {
  let title = normalizedTitle;
  let changed = true;
  while (changed) {
    changed = false;
    for (const suffix of EDITION_SUFFIXES) {
      if (title === suffix) continue;
      if (title.endsWith(` ${suffix}`)) {
        title = title.slice(0, -(suffix.length + 1)).trim();
        changed = true;
        break;
      }
    }
  }
  return title;
}

/**
 * Maps the app's platform labels (and common aliases) to LaunchBox's
 * normalized platform names, e.g. "PlayStation 5" → "sony playstation 5".
 */
const PLATFORM_ALIASES: Record<string, string> = {
  "playstation 5": "sony playstation 5",
  ps5: "sony playstation 5",
  "playstation 4": "sony playstation 4",
  ps4: "sony playstation 4",
  "playstation 3": "sony playstation 3",
  ps3: "sony playstation 3",
  "playstation 2": "sony playstation 2",
  ps2: "sony playstation 2",
  playstation: "sony playstation",
  ps1: "sony playstation",
  psx: "sony playstation",
  "playstation vita": "sony playstation vita",
  "ps vita": "sony playstation vita",
  psp: "sony psp",
  "xbox series x s": "microsoft xbox series x s",
  "xbox series x": "microsoft xbox series x s",
  "xbox series s": "microsoft xbox series x s",
  "xbox one": "microsoft xbox one",
  "xbox 360": "microsoft xbox 360",
  xbox: "microsoft xbox",
  "nintendo switch 2": "nintendo switch 2",
  "switch 2": "nintendo switch 2",
  "nintendo switch": "nintendo switch",
  switch: "nintendo switch",
  "wii u": "nintendo wii u",
  "nintendo wii u": "nintendo wii u",
  wii: "nintendo wii",
  "nintendo wii": "nintendo wii",
  "nintendo 3ds": "nintendo 3ds",
  "3ds": "nintendo 3ds",
  pc: "windows",
  windows: "windows",
  "steam deck": "windows",
  mac: "apple mac os",
  macos: "apple mac os",
  "apple mac os": "apple mac os",
  nes: "nintendo entertainment system",
  "nintendo entertainment system": "nintendo entertainment system",
  snes: "super nintendo entertainment system",
  "super nintendo": "super nintendo entertainment system",
  "super nintendo entertainment system": "super nintendo entertainment system",
  n64: "nintendo 64",
  "nintendo 64": "nintendo 64",
  gamecube: "nintendo gamecube",
  "nintendo gamecube": "nintendo gamecube",
  "game boy": "nintendo game boy",
  "game boy advance": "nintendo game boy advance",
  "game boy color": "nintendo game boy color",
  "nintendo ds": "nintendo ds",
  "sega genesis": "sega genesis",
  "mega drive": "sega genesis",
  "sega mega drive": "sega genesis",
  dreamcast: "sega dreamcast",
  "sega dreamcast": "sega dreamcast",
  "master system": "sega master system",
  "sega master system": "sega master system",
  "game gear": "sega game gear",
  "sega game gear": "sega game gear",
};

export function toLaunchBoxPlatform(platform: string | null | undefined): string {
  if (!platform) return "";
  const normalized = normalizeTitle(platform);
  if (!normalized) return "";
  return PLATFORM_ALIASES[normalized] ?? normalized;
}
