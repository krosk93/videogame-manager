function platformKey(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const CANONICAL_PLATFORMS = [
  "PlayStation 5",
  "PlayStation 4",
  "PlayStation 3",
  "PlayStation 2",
  "PlayStation",
  "PlayStation Vita",
  "PSP",
  "Xbox Series X|S",
  "Xbox One",
  "Xbox 360",
  "Xbox",
  "Nintendo Switch 2",
  "Nintendo Switch",
  "Wii U",
  "Wii",
  "Nintendo GameCube",
  "Nintendo 64",
  "Nintendo Entertainment System",
  "Super Nintendo Entertainment System",
  "Nintendo 3DS",
  "Nintendo DS",
  "Nintendo Game Boy Advance",
  "Nintendo Game Boy Color",
  "Nintendo Game Boy",
  "Virtual Boy",
  "Famicom Disk System",
  "PC",
  "MS-DOS",
  "macOS",
  "Linux",
  "Steam Deck",
  "iOS",
  "Android",
  "Web",
  "Arcade",
  "Sega Genesis",
  "Sega CD",
  "Sega 32X",
  "Sega Saturn",
  "Sega Dreamcast",
  "Sega Master System",
  "Sega Game Gear",
  "Sega SG-1000",
  "Neo Geo AES",
  "Neo Geo CD",
  "Neo Geo Pocket",
  "Neo Geo Pocket Color",
  "Neo Geo MVS",
  "TurboGrafx-16",
  "TurboGrafx-CD",
  "PC-FX",
  "3DO",
  "Atari 2600",
  "Atari 5200",
  "Atari 7800",
  "Atari Jaguar",
  "Atari Lynx",
  "Atari ST",
  "Atari 8-bit",
  "Atari XEGS",
  "Commodore 64",
  "Commodore Amiga",
  "Amiga CD32",
  "Amstrad CPC",
  "ZX Spectrum",
  "MSX",
  "MSX2",
  "ColecoVision",
  "Intellivision",
  "Vectrex",
  "CD-i",
  "Apple II",
  "Apple IIGS",
  "Other",
];

const ALIASES: Record<string, string> = {
  // PlayStation
  ps5: "PlayStation 5",
  ps4: "PlayStation 4",
  ps3: "PlayStation 3",
  ps2: "PlayStation 2",
  ps1: "PlayStation",
  psx: "PlayStation",
  "sony playstation 5": "PlayStation 5",
  "sony playstation 4": "PlayStation 4",
  "sony playstation 3": "PlayStation 3",
  "sony playstation 2": "PlayStation 2",
  "sony playstation": "PlayStation",
  "sony playstation vita": "PlayStation Vita",
  "ps vita": "PlayStation Vita",
  psvita: "PlayStation Vita",
  "sony psp": "PSP",
  "sony psp minis": "PSP",
  "playstation portable": "PSP",

  // Xbox
  "microsoft xbox series x s": "Xbox Series X|S",
  "microsoft xbox series x": "Xbox Series X|S",
  "microsoft xbox series s": "Xbox Series X|S",
  "xbox series x s": "Xbox Series X|S",
  "xbox series xs": "Xbox Series X|S",
  "xbox series x": "Xbox Series X|S",
  "xbox series s": "Xbox Series X|S",
  "microsoft xbox one": "Xbox One",
  "microsoft xbox 360": "Xbox 360",
  "microsoft xbox": "Xbox",

  // Nintendo
  "nintendo wii u": "Wii U",
  "nintendo wii": "Wii",
  "nintendo gamecube": "Nintendo GameCube",
  gamecube: "Nintendo GameCube",
  "nintendo 64": "Nintendo 64",
  n64: "Nintendo 64",
  "nintendo entertainment system": "Nintendo Entertainment System",
  "nintendo nes": "Nintendo Entertainment System",
  nes: "Nintendo Entertainment System",
  "super nintendo entertainment system": "Super Nintendo Entertainment System",
  "super nintendo": "Super Nintendo Entertainment System",
  "super nes": "Super Nintendo Entertainment System",
  "nintendo snes": "Super Nintendo Entertainment System",
  snes: "Super Nintendo Entertainment System",
  "nintendo 3ds": "Nintendo 3DS",
  "3ds": "Nintendo 3DS",
  "nintendo ds": "Nintendo DS",
  nds: "Nintendo DS",
  "nintendo game boy advance": "Nintendo Game Boy Advance",
  "game boy advance": "Nintendo Game Boy Advance",
  gameboyadvance: "Nintendo Game Boy Advance",
  gba: "Nintendo Game Boy Advance",
  "nintendo game boy color": "Nintendo Game Boy Color",
  "game boy color": "Nintendo Game Boy Color",
  gameboycolor: "Nintendo Game Boy Color",
  gbc: "Nintendo Game Boy Color",
  "nintendo game boy": "Nintendo Game Boy",
  "game boy": "Nintendo Game Boy",
  gameboy: "Nintendo Game Boy",
  gb: "Nintendo Game Boy",
  "nintendo virtual boy": "Virtual Boy",
  "nintendo famicom disk system": "Famicom Disk System",
  "famicom disk system": "Famicom Disk System",

  // Computers / PC
  windows: "PC",
  "microsoft windows": "PC",
  "pc microsoft windows": "PC",
  "windows 3 x": "PC",
  "windows 3.x": "PC",
  steam: "PC",
  "apple ios": "iOS",
  "microsoft msx": "MSX",
  "microsoft msx2": "MSX2",
  "microsoft msx2 plus": "MSX2",
  "sinclair zx spectrum": "ZX Spectrum",
  "atari 800": "Atari 8-bit",
  unknown: "Other",
  mac: "macOS",
  macos: "macOS",
  "apple mac os": "macOS",
  "mac os": "macOS",
  "os x": "macOS",
  osx: "macOS",
  dos: "MS-DOS",
  "commodore amiga cd32": "Amiga CD32",
  "ms dos": "MS-DOS",
  "web browser": "Web",
  browser: "Web",

  // Sega
  "sega mega drive": "Sega Genesis",
  "mega drive": "Sega Genesis",
  "sega mega drive genesis": "Sega Genesis",
  genesis: "Sega Genesis",
  "sega mega cd": "Sega CD",
  "mega cd": "Sega CD",
  "32x": "Sega 32X",
  "sega megadrive": "Sega Genesis",
  dreamcast: "Sega Dreamcast",
  "sega dreamcast": "Sega Dreamcast",
  "master system": "Sega Master System",
  "sega master system": "Sega Master System",
  "game gear": "Sega Game Gear",
  "sega game gear": "Sega Game Gear",
  "sg 1000": "Sega SG-1000",
  "sega sg 1000": "Sega SG-1000",

  // SNK / NEC / others
  "snk neo geo aes": "Neo Geo AES",
  "neo geo aes": "Neo Geo AES",
  "neo geo": "Neo Geo AES",
  "snk neo geo cd": "Neo Geo CD",
  "snk neo geo pocket": "Neo Geo Pocket",
  "snk neo geo pocket color": "Neo Geo Pocket Color",
  "snk neo geo mvs": "Neo Geo MVS",
  mvs: "Neo Geo MVS",
  "nec turbografx 16": "TurboGrafx-16",
  "turbografx 16": "TurboGrafx-16",
  "pc engine": "TurboGrafx-16",
  "pc engine turbografx 16": "TurboGrafx-16",
  "nec turbografx cd": "TurboGrafx-CD",
  "turbografx cd": "TurboGrafx-CD",
  "pc engine cd": "TurboGrafx-CD",
  "nec pc fx": "PC-FX",
  "pc fx": "PC-FX",
  "3do interactive multiplayer": "3DO",
  "panasonic 3do": "3DO",
  "philips cdi": "CD-i",
  "philips cd i": "CD-i",
  cd_i: "CD-i",
  "mattel intellivision": "Intellivision",
  "gce vectrex": "Vectrex",
  "atari 8 bit": "Atari 8-bit",
  "apple ii gs": "Apple IIGS",
  mame: "Arcade",
  "arcade game": "Arcade",
};

const PLATFORM_LOOKUP = new Map<string, string>();
for (const platform of CANONICAL_PLATFORMS) {
  PLATFORM_LOOKUP.set(platformKey(platform), platform);
}
for (const [alias, canonical] of Object.entries(ALIASES)) {
  PLATFORM_LOOKUP.set(platformKey(alias), canonical);
}

export function canonicalPlatformList(): readonly string[] {
  return CANONICAL_PLATFORMS;
}

/**
 * Normalizes platform names coming from different sources (LaunchBox's
 * "Sony Playstation 5", IGDB's "PC (Microsoft Windows)", Title Screen's "ps2",
 * manual input…) into the app's canonical labels ("PlayStation 5", "PC", …).
 * Unknown values are preserved (trimmed) instead of being dropped.
 */
export function canonicalizePlatform(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const mapped = PLATFORM_LOOKUP.get(platformKey(trimmed));
  if (mapped) return mapped;
  return trimmed;
}

/** Canonicalizes a list of platform labels, dropping empty values and duplicates. */
export function canonicalizePlatforms(values: readonly (string | null | undefined)[]): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    const canonical = canonicalizePlatform(value);
    if (!canonical || seen.has(canonical)) continue;
    seen.add(canonical);
    result.push(canonical);
  }
  return result;
}
