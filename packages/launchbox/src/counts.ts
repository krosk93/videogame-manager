import { existsSync, statSync } from "node:fs";
import Database from "better-sqlite3";
import { canonicalizePlatform } from "@vgm/providers";

export interface PlatformCatalog {
  /** Total distinct LaunchBox titles per canonical platform. */
  totals(): Record<string, number>;
}

export interface LaunchBoxPlatformCatalogOptions {
  dbPath: string;
}

/**
 * Lazily computes how many distinct titles LaunchBox has for each canonical
 * platform. Results are cached until the LaunchBox SQLite file changes, so the
 * API can expose coverage (owned / total) without extra external calls.
 */
export function createLaunchBoxPlatformCatalog(
  options: LaunchBoxPlatformCatalogOptions,
): PlatformCatalog {
  let cache: { mtimeMs: number; totals: Record<string, number> } | null = null;

  function loadTotals(): Record<string, number> {
    try {
      if (!existsSync(options.dbPath)) return cache?.totals ?? {};
      const mtimeMs = statSync(options.dbPath).mtimeMs;
      if (cache && cache.mtimeMs === mtimeMs) return cache.totals;

      const database = new Database(options.dbPath, { readonly: true, fileMustExist: true });
      try {
        const statement = database.prepare(
          `SELECT platform, name_norm FROM games
           WHERE platform IS NOT NULL AND platform <> ''`,
        );
        const namesByPlatform = new Map<string, Set<string>>();
        for (const row of statement.iterate() as IterableIterator<{
          platform: string;
          name_norm: string;
        }>) {
          const platform = canonicalizePlatform(row.platform);
          if (!platform) continue;
          let names = namesByPlatform.get(platform);
          if (!names) {
            names = new Set<string>();
            namesByPlatform.set(platform, names);
          }
          names.add(row.name_norm);
        }

        const totals: Record<string, number> = {};
        for (const [platform, names] of namesByPlatform) {
          totals[platform] = names.size;
        }
        cache = { mtimeMs, totals };
        return totals;
      } finally {
        database.close();
      }
    } catch {
      return cache?.totals ?? {};
    }
  }

  return { totals: loadTotals };
}
