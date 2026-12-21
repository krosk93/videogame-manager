export interface MetadataSourceInfo {
  label: string;
  className: string;
  title: string;
}

type Translate = (key: string, vars?: Record<string, string | number>) => string;

export const COVER_HOSTS = ["images.igdb.com", "images.launchbox-app.com"] as const;

export function metadataSourceInfo(
  source: string | null | undefined,
  t: Translate = (key) => key,
): MetadataSourceInfo {
  if (source === "launchbox") {
    return {
      label: "LaunchBox",
      className: "metadata-launchbox",
      title: t("Metadades trobades a la base de dades de LaunchBox"),
    };
  }
  if (source === "igdb") {
    return {
      label: "IGDB",
      className: "metadata-igdb",
      title: t("Metadades trobades a la base de dades d'IGDB"),
    };
  }
  return {
    label: t("Cap"),
    className: "metadata-none",
    title: t("No s'ha trobat a LaunchBox ni a IGDB"),
  };
}

export function initials(name: string): string {
  const words = name
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return "?";
  return words
    .slice(0, 2)
    .map((word) => word[0]!.toUpperCase())
    .join("");
}

/**
 * Only covers served from the CSP-allowed hosts or the same origin are rendered.
 * Anything else falls back to the deterministic local placeholder.
 */
export function safeCoverUrl(url: string | null | undefined): string | null {
  const value = url?.trim();
  if (!value) return null;
  if (value.startsWith("/") && !value.startsWith("//")) return value;
  try {
    const parsed = new URL(value, "https://gameshelf.invalid");
    if (parsed.origin === "https://gameshelf.invalid") {
      return parsed.pathname.startsWith("/") && !value.startsWith("//") ? value : null;
    }
    if (parsed.protocol !== "https:") return null;
    return (COVER_HOSTS as readonly string[]).includes(parsed.hostname) ? value : null;
  } catch {
    return null;
  }
}

export type PlaceholderTone = "cyan" | "magenta" | "yellow" | "neutral";

export function placeholderTone(seed: string): PlaceholderTone {
  const tones: PlaceholderTone[] = ["cyan", "magenta", "yellow", "neutral"];
  let hash = 0;
  for (let index = 0; index < seed.length; index += 1) {
    hash = (hash * 31 + seed.charCodeAt(index)) >>> 0;
  }
  return tones[hash % tones.length]!;
}
