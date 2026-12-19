/** Cover types kept from LaunchBox's 1.4M image records, in preference order. */
export const COVER_PRIORITY: Record<string, number> = {
  "Box - Front": 1,
  "Box - Front - Reconstructed": 2,
  "Fanart - Box - Front": 3,
  "Box - 3D": 4,
};

export const LAUNCHBOX_SCHEMA_SQL = `
  CREATE TABLE meta (
    key TEXT PRIMARY KEY,
    value TEXT
  );

  CREATE TABLE games (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    name_norm TEXT NOT NULL,
    platform TEXT NOT NULL,
    platform_norm TEXT NOT NULL,
    release_date TEXT,
    release_year INTEGER,
    overview TEXT,
    developer TEXT,
    publisher TEXT,
    genres TEXT,
    esrb TEXT,
    max_players TEXT,
    community_rating REAL,
    cooperative INTEGER,
    release_type TEXT
  );
  CREATE INDEX idx_games_name_norm ON games(name_norm);
  CREATE INDEX idx_games_platform_norm ON games(platform_norm);

  CREATE TABLE alternate_names (
    game_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    name_norm TEXT NOT NULL,
    region TEXT
  );
  CREATE INDEX idx_alternate_name_norm ON alternate_names(name_norm);
  CREATE INDEX idx_alternate_game_id ON alternate_names(game_id);

  CREATE TABLE covers (
    game_id INTEGER NOT NULL,
    file_name TEXT NOT NULL,
    type TEXT NOT NULL,
    region TEXT,
    priority INTEGER NOT NULL
  );
  CREATE INDEX idx_covers_game ON covers(game_id, priority);
`;

export interface LaunchBoxImportStats {
  games: number;
  alternateNames: number;
  covers: number;
}

export interface LaunchBoxGameRow {
  id: number;
  name: string;
  platform: string;
  platform_norm: string;
  release_date: string | null;
  overview: string | null;
  developer: string | null;
  publisher: string | null;
  genres: string | null;
  esrb: string | null;
  max_players: string | null;
  release_type: string | null;
}
