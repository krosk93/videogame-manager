import { index, integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  passwordHash: text("password_hash").notNull(),
  role: text("role").notNull().default("user"),
  shareSlug: text("share_slug"),
  libraryPublic: integer("library_public", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at").notNull(),
});

export const sessions = sqliteTable(
  "sessions",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: text("expires_at").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [index("idx_sessions_user").on(table.userId)],
);

export const games = sqliteTable(
  "games",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    summary: text("summary"),
    coverUrl: text("cover_url"),
    igdbId: integer("igdb_id"),
    launchboxId: integer("launchbox_id"),
    metadataSource: text("metadata_source"),
    developer: text("developer"),
    publisher: text("publisher"),
    genres: text("genres"),
    releaseDate: text("release_date"),
    esrb: text("esrb"),
    enrichmentAttemptedAt: text("enrichment_attempted_at"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [index("idx_games_name").on(table.name)],
);

export const products = sqliteTable(
  "products",
  {
    id: text("id").primaryKey(),
    gtin: text("gtin").notNull().unique(),
    code: text("code").notNull(),
    codeFormat: text("code_format").notNull(),
    title: text("title").notNull(),
    platform: text("platform"),
    region: text("region"),
    edition: text("edition"),
    gameId: text("game_id")
      .notNull()
      .references(() => games.id),
    source: text("source").notNull(),
    confidence: integer("confidence").notNull().default(60),
    raw: text("raw"),
    verified: integer("verified", { mode: "boolean" }).notNull().default(false),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [index("idx_products_game").on(table.gameId), index("idx_products_platform").on(table.platform)],
);

export const libraryItems = sqliteTable(
  "library_items",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    gameId: text("game_id")
      .notNull()
      .references(() => games.id),
    productId: text("product_id").references(() => products.id),
    platform: text("platform").notNull(),
    ownership: text("ownership").notNull().default("physical"),
    status: text("status").notNull().default("owned"),
    region: text("region"),
    condition: text("condition"),
    notes: text("notes"),
    acquiredAt: text("acquired_at"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    index("idx_library_user").on(table.userId),
    index("idx_library_user_game").on(table.userId, table.gameId),
  ],
);

export const wishlistItems = sqliteTable(
  "wishlist_items",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    gameId: text("game_id")
      .notNull()
      .references(() => games.id),
    productId: text("product_id").references(() => products.id),
    platform: text("platform").notNull(),
    notes: text("notes"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    index("idx_wishlist_user").on(table.userId),
    index("idx_wishlist_user_platform").on(table.userId, table.platform),
  ],
);

export const titleCodes = sqliteTable(
  "title_codes",
  {
    id: text("id").primaryKey(),
    /** Compact normalized code, e.g. SLES53044. */
    code: text("code").notNull().unique(),
    /** Display form, e.g. SLES-53044. */
    displayCode: text("display_code").notNull(),
    gameId: text("game_id")
      .notNull()
      .references(() => games.id),
    platform: text("platform"),
    region: text("region"),
    releaseYear: integer("release_year"),
    source: text("source").notNull(),
    raw: text("raw"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [index("idx_title_codes_game").on(table.gameId)],
);

export const titleCodeMisses = sqliteTable("title_code_misses", {
  code: text("code").primaryKey(),
  source: text("source"),
  fetchedAt: text("fetched_at").notNull(),
  expiresAt: text("expires_at").notNull(),
});

export const lookupCache = sqliteTable("lookup_cache", {
  gtin: text("gtin").primaryKey(),
  status: text("status").notNull(),
  productId: text("product_id").references(() => products.id),
  source: text("source"),
  raw: text("raw"),
  fetchedAt: text("fetched_at").notNull(),
  expiresAt: text("expires_at"),
});

export const externalAccounts = sqliteTable(
  "external_accounts",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    externalId: text("external_id").notNull(),
    displayName: text("display_name"),
    metadata: text("metadata"),
    linkedAt: text("linked_at").notNull(),
  },
  (table) => [uniqueIndex("uq_external_account").on(table.userId, table.provider, table.externalId)],
);

export const appSettings = sqliteTable("app_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const invitations = sqliteTable(
  "invitations",
  {
    id: text("id").primaryKey(),
    token: text("token").notNull().unique(),
    note: text("note"),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    usedBy: text("used_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: text("created_at").notNull(),
    usedAt: text("used_at"),
  },
  (table) => [index("idx_invitations_created_by").on(table.createdBy)],
);

export const priceEntries = sqliteTable(
  "price_entries",
  {
    id: text("id").primaryKey(),
    title: text("title").notNull(),
    /** Compact, accent-free title used to match library games. */
    titleKey: text("title_key").notNull(),
    consoleSlug: text("console_slug").notNull(),
    platform: text("platform").notNull(),
    looseCents: integer("loose_cents"),
    completeCents: integer("complete_cents"),
    newCents: integer("new_cents"),
    priceDate: text("price_date"),
    importedAt: text("imported_at").notNull(),
    /** exact | alias | fuzzy | manual | unmatched */
    matchStatus: text("match_status").notNull().default("unmatched"),
    matchScore: real("match_score"),
    matchedTitle: text("matched_title"),
    matchedPlatform: text("matched_platform"),
    resolvedSource: text("resolved_source"),
    resolvedExternalId: text("resolved_external_id"),
    resolvedGameId: text("resolved_game_id").references(() => games.id, { onDelete: "set null" }),
    resolutionUpdatedAt: text("resolution_updated_at"),
  },
  (table) => [
    uniqueIndex("uq_price_entry_title_platform").on(table.titleKey, table.platform),
    index("idx_price_entries_platform").on(table.platform),
  ],
);

export const priceImports = sqliteTable("price_imports", {
  id: text("id").primaryKey(),
  filename: text("filename").notNull(),
  totalRows: integer("total_rows").notNull(),
  importedRows: integer("imported_rows").notNull(),
  skippedRows: integer("skipped_rows").notNull(),
  createdAt: text("created_at").notNull(),
});

export type UserRole = "user" | "admin";
export type UserRow = typeof users.$inferSelect;
export type SessionRow = typeof sessions.$inferSelect;
export type GameRow = typeof games.$inferSelect;
export type ProductRow = typeof products.$inferSelect;
export type LibraryItemRow = typeof libraryItems.$inferSelect;
export type WishlistItemRow = typeof wishlistItems.$inferSelect;
export type TitleCodeRow = typeof titleCodes.$inferSelect;
export type LookupCacheRow = typeof lookupCache.$inferSelect;
export type AppSettingRow = typeof appSettings.$inferSelect;
export type InvitationRow = typeof invitations.$inferSelect;
export type PriceEntryRow = typeof priceEntries.$inferSelect;
export type PriceImportRow = typeof priceImports.$inferSelect;
