export interface HomeSummaryItem {
  id: string;
  ownership: "physical" | "digital";
  game: { id: string; name: string };
}

export interface HomeSummaryWishlistItem {
  id: string;
  platform: string;
  game: { id: string; name: string };
}

export interface HomeSummary {
  totalItems: number;
  uniqueTitles: number;
  physical: number;
  digital: number;
  wishlistCount: number;
  wishlistPreview: Array<{ id: string; name: string; platform: string }>;
}

export function summarizeHome(
  items: readonly HomeSummaryItem[],
  wishlist: readonly HomeSummaryWishlistItem[],
  previewLimit = 3,
): HomeSummary {
  let physical = 0;
  let digital = 0;
  const titles = new Set<string>();
  for (const item of items) {
    titles.add(item.game.id);
    if (item.ownership === "physical") physical += 1;
    else digital += 1;
  }
  const limit = Math.max(0, previewLimit);
  return {
    totalItems: items.length,
    uniqueTitles: titles.size,
    physical,
    digital,
    wishlistCount: wishlist.length,
    wishlistPreview: wishlist.slice(0, limit).map((item) => ({
      id: item.id,
      name: item.game.name,
      platform: item.platform,
    })),
  };
}
