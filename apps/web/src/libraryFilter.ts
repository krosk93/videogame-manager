import { canonicalizePlatform } from "@vgm/providers";

export type OwnershipFilter = "all" | "physical" | "digital";

export interface LibraryFilterItem {
  id: string;
  platform: string;
  ownership: "physical" | "digital";
  region?: string | null;
  condition?: string | null;
  notes?: string | null;
  game: { id: string; name: string };
  product?: { title?: string | null; gtin?: string | null } | null;
}

export interface LibraryFilters {
  query?: string;
  platform?: string;
  ownership?: OwnershipFilter;
}

export interface LibrarySummary {
  total: number;
  games: number;
  physical: number;
  digital: number;
}

export function filterLibraryItems<T extends LibraryFilterItem>(
  items: readonly T[],
  filters: LibraryFilters,
): T[] {
  const platform =
    filters.platform && filters.platform !== "all" ? filters.platform : undefined;
  const ownership = filters.ownership ?? "all";
  const query = filters.query?.trim().toLowerCase() ?? "";

  return items.filter((item) => {
    if (
      platform &&
      (canonicalizePlatform(item.platform) ?? item.platform) !== platform
    ) {
      return false;
    }
    if (ownership !== "all" && item.ownership !== ownership) return false;
    if (!query) return true;
    return [
      item.game.name,
      item.product?.title ?? "",
      item.platform,
      item.region ?? "",
      item.condition ?? "",
      item.notes ?? "",
      item.product?.gtin ?? "",
    ].some((value) => value.toLowerCase().includes(query));
  });
}

export function summarizeLibraryItems<T extends LibraryFilterItem>(
  items: readonly T[],
): LibrarySummary {
  let physical = 0;
  let digital = 0;
  const games = new Set<string>();
  for (const item of items) {
    games.add(item.game.id);
    if (item.ownership === "physical") physical += 1;
    else digital += 1;
  }
  return { total: items.length, games: games.size, physical, digital };
}
