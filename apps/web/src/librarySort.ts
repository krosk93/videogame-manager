import { CONDITIONS } from "./constants";

export type LibrarySortKey = "name" | "platform" | "condition";
export type LibrarySortDirection = "asc" | "desc";

export interface SortableLibraryItem {
  id: string;
  platform: string;
  condition: string | null;
  game: { name: string };
}

const CONDITION_ORDER = new Map(
  CONDITIONS.map((condition, index) => [condition.toLocaleLowerCase("ca"), index]),
);

function compareText(a: string, b: string): number {
  return a.localeCompare(b, "ca", { sensitivity: "base", numeric: true });
}

function itemName(item: SortableLibraryItem): string {
  return item.game.name.trim() || "Sense títol";
}

function conditionRank(condition: string | null | undefined): number | null {
  const value = condition?.trim();
  if (!value) return null;
  return CONDITION_ORDER.get(value.toLocaleLowerCase("ca")) ?? CONDITIONS.length;
}

function compareCondition(
  a: string | null | undefined,
  b: string | null | undefined,
  direction: LibrarySortDirection,
): number {
  const aValue = a?.trim() ?? "";
  const bValue = b?.trim() ?? "";
  if (!aValue || !bValue) {
    if (!aValue && !bValue) return 0;
    // Items without condition always go last, regardless of direction.
    return aValue ? -1 : 1;
  }

  const aRank = conditionRank(aValue) ?? CONDITIONS.length;
  const bRank = conditionRank(bValue) ?? CONDITIONS.length;
  if (aRank !== bRank) {
    return direction === "asc" ? aRank - bRank : bRank - aRank;
  }

  const text = compareText(aValue, bValue);
  return direction === "asc" ? text : -text;
}

/** Returns a sorted copy without mutating the source list. */
export function sortLibraryItems<T extends SortableLibraryItem>(
  items: readonly T[],
  sortBy: LibrarySortKey,
  direction: LibrarySortDirection,
): T[] {
  return [...items].sort((a, b) => {
    let result = 0;
    if (sortBy === "condition") {
      result = compareCondition(a.condition, b.condition, direction);
    } else if (sortBy === "name") {
      result = compareText(itemName(a), itemName(b));
      if (result !== 0) result = direction === "asc" ? result : -result;
    } else {
      result = compareText(a.platform, b.platform);
      if (result !== 0) result = direction === "asc" ? result : -result;
    }
    if (result !== 0) return result;

    // Stable, predictable tie-breakers.
    const byName = compareText(itemName(a), itemName(b));
    if (byName !== 0) return byName;
    const byPlatform = compareText(a.platform, b.platform);
    if (byPlatform !== 0) return byPlatform;
    return a.id.localeCompare(b.id);
  });
}
