import { canonicalizePlatform } from "@vgm/providers";

export interface PlatformStat {
  platform: string;
  /** Distinct owned titles on this platform. */
  ownedTitles: number;
  /** Number of library entries on this platform. */
  ownedItems: number;
  /** Distinct titles in LaunchBox for this platform, when available. */
  totalTitles: number | null;
}

export interface PlatformStatItem {
  platform: string;
  game: { id: string };
}

export function computePlatformStats(
  items: readonly PlatformStatItem[],
  platformTotals: Record<string, number> = {},
): PlatformStat[] {
  const buckets = new Map<string, { games: Set<string>; items: number }>();
  for (const item of items) {
    const platform = canonicalizePlatform(item.platform) ?? item.platform;
    let bucket = buckets.get(platform);
    if (!bucket) {
      bucket = { games: new Set<string>(), items: 0 };
      buckets.set(platform, bucket);
    }
    bucket.games.add(item.game.id);
    bucket.items += 1;
  }

  return [...buckets.entries()]
    .map(([platform, bucket]) => {
      const total = platformTotals[platform];
      return {
        platform,
        ownedTitles: bucket.games.size,
        ownedItems: bucket.items,
        totalTitles: typeof total === "number" ? total : null,
      };
    })
    .sort((a, b) => a.platform.localeCompare(b.platform, "ca"));
}

export function coveragePercent(stat: PlatformStat): number | null {
  if (stat.totalTitles === null || stat.totalTitles <= 0) return null;
  return Math.min(100, (stat.ownedTitles / stat.totalTitles) * 100);
}
