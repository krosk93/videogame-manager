import type Database from "better-sqlite3";

/**
 * Idempotent schema creation. Keeps the MVP dependency-free (no migration CLI)
 * while staying compatible with Drizzle's typed schema.
 */
export function migrate(sqlite: Database.Database): void {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      share_slug TEXT,
      library_public INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

    CREATE TABLE IF NOT EXISTS games (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      summary TEXT,
      cover_url TEXT,
      igdb_id INTEGER,
      launchbox_id INTEGER,
      metadata_source TEXT,
      developer TEXT,
      publisher TEXT,
      genres TEXT,
      release_date TEXT,
      esrb TEXT,
      enrichment_attempted_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_games_name ON games(name);

    CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY,
      gtin TEXT NOT NULL UNIQUE,
      code TEXT NOT NULL,
      code_format TEXT NOT NULL,
      title TEXT NOT NULL,
      platform TEXT,
      region TEXT,
      edition TEXT,
      game_id TEXT NOT NULL REFERENCES games(id),
      source TEXT NOT NULL,
      confidence INTEGER NOT NULL DEFAULT 60,
      raw TEXT,
      verified INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_products_game ON products(game_id);
    CREATE INDEX IF NOT EXISTS idx_products_platform ON products(platform);

    CREATE TABLE IF NOT EXISTS library_items (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      game_id TEXT NOT NULL REFERENCES games(id),
      product_id TEXT REFERENCES products(id),
      platform TEXT NOT NULL,
      ownership TEXT NOT NULL DEFAULT 'physical',
      status TEXT NOT NULL DEFAULT 'owned',
      region TEXT,
      condition TEXT,
      notes TEXT,
      acquired_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_library_user ON library_items(user_id);
    CREATE INDEX IF NOT EXISTS idx_library_user_game ON library_items(user_id, game_id);

    CREATE TABLE IF NOT EXISTS wishlist_items (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      game_id TEXT NOT NULL REFERENCES games(id),
      product_id TEXT REFERENCES products(id),
      platform TEXT NOT NULL,
      notes TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_wishlist_user ON wishlist_items(user_id);
    CREATE INDEX IF NOT EXISTS idx_wishlist_user_platform ON wishlist_items(user_id, platform);

    CREATE TABLE IF NOT EXISTS title_codes (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      display_code TEXT NOT NULL,
      game_id TEXT NOT NULL REFERENCES games(id),
      platform TEXT,
      region TEXT,
      release_year INTEGER,
      source TEXT NOT NULL,
      raw TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_title_codes_game ON title_codes(game_id);

    CREATE TABLE IF NOT EXISTS title_code_misses (
      code TEXT PRIMARY KEY,
      source TEXT,
      fetched_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS lookup_cache (
      gtin TEXT PRIMARY KEY,
      status TEXT NOT NULL,
      product_id TEXT REFERENCES products(id),
      source TEXT,
      raw TEXT,
      fetched_at TEXT NOT NULL,
      expires_at TEXT
    );

    CREATE TABLE IF NOT EXISTS price_quotes (
      id TEXT PRIMARY KEY,
      game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
      platform TEXT NOT NULL,
      region_key TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'matched',
      product_id TEXT,
      product_name TEXT,
      console_name TEXT,
      loose_price_cents INTEGER,
      cib_price_cents INTEGER,
      new_price_cents INTEGER,
      currency TEXT NOT NULL DEFAULT 'USD',
      raw TEXT,
      fetched_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_price_quotes_game_platform_region
      ON price_quotes(game_id, platform, region_key);
    CREATE INDEX IF NOT EXISTS idx_price_quotes_expires ON price_quotes(expires_at);

    CREATE TABLE IF NOT EXISTS external_accounts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      provider TEXT NOT NULL,
      external_id TEXT NOT NULL,
      display_name TEXT,
      metadata TEXT,
      linked_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_external_account
      ON external_accounts(user_id, provider, external_id);
  `);

  // Forward-compatible migration for databases created by earlier versions.
  ensureColumn(sqlite, "games", "summary", "TEXT");
  ensureColumn(sqlite, "games", "enrichment_attempted_at", "TEXT");
  ensureColumn(sqlite, "games", "launchbox_id", "INTEGER");
  ensureColumn(sqlite, "games", "metadata_source", "TEXT");
  ensureColumn(sqlite, "games", "esrb", "TEXT");
  ensureColumn(sqlite, "users", "share_slug", "TEXT");
  ensureColumn(sqlite, "users", "library_public", "INTEGER NOT NULL DEFAULT 0");
  sqlite.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_share_slug ON users(share_slug)");

  const addedLibraryRegion = ensureColumn(sqlite, "library_items", "region", "TEXT");
  if (addedLibraryRegion) {
    // Seed the new per-item region from the already resolved product release region.
    sqlite.exec(`
      UPDATE library_items
      SET region = (
        SELECT products.region FROM products WHERE products.id = library_items.product_id
      )
      WHERE region IS NULL
        AND ownership = 'physical'
        AND product_id IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM products
          WHERE products.id = library_items.product_id AND products.region IS NOT NULL
        )
    `);
  }
}

function ensureColumn(
  sqlite: Database.Database,
  table: string,
  column: string,
  definition: string,
): boolean {
  const columns = sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (columns.some((entry) => entry.name === column)) return false;
  sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  return true;
}
