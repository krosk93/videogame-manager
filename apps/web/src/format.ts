import type { CSSProperties } from "react";

export interface MetadataSourceInfo {
  label: string;
  className: string;
  title: string;
}

type Translate = (key: string, vars?: Record<string, string | number>) => string;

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

export function hueFor(id: string): number {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) % 360;
  return hash;
}

export function coverStyle(coverUrl: string | null, id: string): CSSProperties {
  if (coverUrl) return {};
  const hue = hueFor(id);
  return {
    background: `linear-gradient(145deg, hsl(${hue} 55% 34%), hsl(${(hue + 55) % 360} 60% 20%))`,
  };
}
