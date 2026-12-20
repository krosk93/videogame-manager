import { existsSync } from "node:fs";
import Database from "better-sqlite3";
import type { LaunchBoxGameRow } from "./db";

export interface LaunchBoxCatalogRow {
  id: number;
  name: string;
  platform: string;
  releaseYear: number | null;
  aliases: string[];
}

/**
 * Streams LaunchBox games (with their alternate names) for the derived search
 * index. Returns false when the database does not exist.
 */
export function visitLaunchBoxCatalog(
  dbPath: string,
  visit: (row: LaunchBoxCatalogRow) => void,
): boolean {
  if (!existsSync(dbPath)) return false;
  const database = new Database(dbPath, { readonly: true, fileMustExist: true });
  try {
    const aliasMap = new Map<number, string[]>();
    const aliasRows = database
      .prepare("SELECT game_id, name FROM alternate_names WHERE name IS NOT NULL AND trim(name) <> ''")
      .iterate() as IterableIterator<{ game_id: number; name: string }>;
    for (const row of aliasRows) {
      const list = aliasMap.get(row.game_id);
      if (list) list.push(row.name);
      else aliasMap.set(row.game_id, [row.name]);
    }

    const games = database
      .prepare(
        `SELECT id, name, platform, platform_norm, release_date, overview, developer,
                publisher, genres, esrb, max_players, release_type, release_year
         FROM games`,
      )
      .iterate() as IterableIterator<LaunchBoxGameRow & { release_year?: number | null }>;
    for (const game of games) {
      if (!game.name?.trim() || !game.platform?.trim()) continue;
      visit({
        id: game.id,
        name: game.name,
        platform: game.platform,
        releaseYear: game.release_year ?? null,
        aliases: aliasMap.get(game.id) ?? [],
      });
    }
    return true;
  } finally {
    database.close();
  }
}
