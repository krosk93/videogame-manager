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

/**
 * Spaced, accent-free, lowercase title used for comparisons:
 * "Pokémon & Co." → "pokemon and co".
 */
export function normalizeSearchTitle(value: string): string {
  const base = value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['’`]/g, "");
  const tokens = base.replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  return tokens || value.trim().toLowerCase();
}

/** Compact key without spaces/punctuation: "Fix-It Felix, Jr" → "fixitfelixjr". */
export function compactTitleKey(value: string): string {
  return normalizeSearchTitle(value).replace(/\s+/g, "");
}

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

export function searchTokens(value: string): string[] {
  const normalized = normalizeSearchTitle(value);
  return normalized ? normalized.split(/\s+/).filter(Boolean) : [];
}
