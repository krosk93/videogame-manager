import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import {
  games,
  libraryItems,
  lookupCache,
  products,
  titleCodeMisses,
  titleCodes,
  wishlistItems,
  type Db,
  type GameRow,
  type ProductRow,
  type TitleCodeRow,
} from "@vgm/db";
import {
  canonicalizePlatform,
  cleanGameTitleForSearch,
  formatTitleCode,
  InvalidTitleCodeError,
  normalizeCode,
  normalizeTitleCode,
  ProviderUnavailableError,
  type BarcodeProvider,
  type GameMetadata,
  type GameMetadataProvider,
  type NormalizedCode,
  type ProviderResult,
  type TitleCodeProvider,
} from "@vgm/providers";

export interface CatalogServiceOptions {
  db: Db;
  providers: BarcodeProvider[];
  /** Metadata providers in priority order (e.g. LaunchBox offline, then IGDB). */
  metadataProviders?: GameMetadataProvider[];
  /** Resolves publisher/disc serials such as SLES-53044 (Title Screen API). */
  titleCodeProvider?: TitleCodeProvider;
  /** How long a "not found" result is trusted before asking providers again. */
  negativeCacheTtlMs?: number;
  /** How long before retrying a failed/unmatched metadata enrichment attempt. */
  enrichmentRetryMs?: number;
  /** Called after canonical games/products change so the search index stays fresh. */
  onGameChanged?: (gameId?: string) => void;
  now?: () => Date;
}

export interface LookupSuccess {
  normalized: NormalizedCode;
  cached: boolean;
  product: ProductRow;
  game: GameRow;
}

export interface LookupNotFound {
  normalized: NormalizedCode;
  cached: boolean;
  product: null;
  game: null;
}

export type LookupOutcome = LookupSuccess | LookupNotFound;

export interface ManualProductInput {
  title: string;
  code?: string;
  platform?: string;
  region?: string;
  edition?: string;
  developer?: string;
  publisher?: string;
}

export interface ManualProductResult {
  game: GameRow;
  product: ProductRow | null;
  normalized: NormalizedCode | null;
  titleCode: TitleCodeRow | null;
}

export interface TitleCodeLookupSuccess {
  normalizedCode: string;
  cached: boolean;
  titleCode: TitleCodeRow;
  game: GameRow;
}

export interface TitleCodeLookupNotFound {
  normalizedCode: string;
  cached: boolean;
  titleCode: null;
  game: null;
}

export type TitleCodeLookupOutcome = TitleCodeLookupSuccess | TitleCodeLookupNotFound;

interface StoredLookup {
  product: ProductRow;
  game: GameRow;
}

const DEFAULT_NEGATIVE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const DEFAULT_ENRICHMENT_RETRY_MS = 24 * 60 * 60 * 1000;

export function createCatalogService(options: CatalogServiceOptions) {
  const { db, providers } = options;
  const metadataProviders = options.metadataProviders ?? [];
  const titleCodeProvider = options.titleCodeProvider;
  const negativeTtlMs = options.negativeCacheTtlMs ?? DEFAULT_NEGATIVE_TTL_MS;
  const enrichmentRetryMs = options.enrichmentRetryMs ?? DEFAULT_ENRICHMENT_RETRY_MS;
  const onGameChanged = options.onGameChanged;
  const now = options.now ?? (() => new Date());
  const inFlight = new Map<string, Promise<StoredLookup | null>>();
  const inFlightTitleCodes = new Map<string, Promise<TitleCodeLookupOutcome>>();

  function findProductWithGame(gtin: string): StoredLookup | null {
    return (
      db
        .select({ product: products, game: games })
        .from(products)
        .innerJoin(games, eq(products.gameId, games.id))
        .where(eq(products.gtin, gtin))
        .get() ?? null
    );
  }

  function findOrCreateGame(
    name: string,
    meta: { developer?: string | null; publisher?: string | null } = {},
  ): GameRow {
    const existing = db
      .select()
      .from(games)
      .where(sql`lower(${games.name}) = lower(${name})`)
      .get();
    if (existing) return existing;

    const nowIso = now().toISOString();
    const game: GameRow = {
      id: randomUUID(),
      name,
      summary: null,
      coverUrl: null,
      igdbId: null,
      launchboxId: null,
      metadataSource: null,
      developer: meta.developer ?? null,
      publisher: meta.publisher ?? null,
      genres: null,
      releaseDate: null,
      esrb: null,
      enrichmentAttemptedAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    db.insert(games).values(game).run();
    onGameChanged?.(game.id);
    return game;
  }

  /**
   * Best-effort metadata enrichment using the provider chain in priority order
   * (LaunchBox offline catalog first, IGDB as fallback). The first provider that
   * returns a match wins; later providers are not called. Never breaks a barcode
   * lookup or manual add, and failed/unmatched attempts are throttled.
   */
  async function enrichGame(
    game: GameRow,
    context: { platform?: string | null } = {},
  ): Promise<GameRow> {
    if (metadataProviders.length === 0) return game;

    // LaunchBox has priority: once a game is linked to LaunchBox we're done.
    // Without LaunchBox, IGDB metadata is final. If a game only has IGDB data
    // and LaunchBox becomes available later, we still try LaunchBox once.
    const launchboxFirst = metadataProviders[0]?.name === "launchbox";
    if (launchboxFirst) {
      if (game.launchboxId !== null) return game;
    } else if (game.igdbId !== null) {
      return game;
    }

    const nowMs = now().getTime();
    if (game.enrichmentAttemptedAt) {
      const attempted = Date.parse(game.enrichmentAttemptedAt);
      if (!Number.isNaN(attempted) && nowMs - attempted < enrichmentRetryMs) return game;
    }

    const attemptIso = new Date(nowMs).toISOString();
    let match: GameMetadata | null = null;
    const platformHint = canonicalizePlatform(context.platform);

    try {
      const query = cleanGameTitleForSearch(game.name);
      for (const provider of metadataProviders) {
        try {
          const results = await provider.searchGames(query, {
            platform: platformHint,
            limit: 1,
          });
          if (results[0]) {
            match = results[0];
            break;
          }
        } catch {
          // A broken/unconfigured provider should not block the next one in the chain.
        }
        // Previous IGDB enrichment exists: a LaunchBox miss must not trigger IGDB again.
        if (launchboxFirst && game.igdbId !== null && provider.name === "launchbox") break;
      }

      if (!match) {
        db.update(games)
          .set({ enrichmentAttemptedAt: attemptIso })
          .where(eq(games.id, game.id))
          .run();
        return { ...game, enrichmentAttemptedAt: attemptIso };
      }

      const source = match.source || "unknown";
      const numericId = Number.parseInt(match.externalId, 10);
      const hasNumericId = Number.isFinite(numericId);

      const updated: GameRow = {
        ...game,
        coverUrl: match.coverUrl ?? game.coverUrl,
        summary: match.summary ?? game.summary,
        developer: game.developer ?? match.developer,
        publisher: game.publisher ?? match.publisher,
        genres: match.genres.length > 0 ? JSON.stringify(match.genres) : game.genres,
        releaseDate: match.releaseDate ?? game.releaseDate,
        esrb: match.esrb ?? game.esrb,
        igdbId: source === "igdb" && hasNumericId ? numericId : game.igdbId,
        launchboxId: source === "launchbox" && hasNumericId ? numericId : game.launchboxId,
        metadataSource: source,
        enrichmentAttemptedAt: attemptIso,
        updatedAt: attemptIso,
      };

      db.update(games)
        .set({
          coverUrl: updated.coverUrl,
          summary: updated.summary,
          developer: updated.developer,
          publisher: updated.publisher,
          genres: updated.genres,
          releaseDate: updated.releaseDate,
          esrb: updated.esrb,
          igdbId: updated.igdbId,
          launchboxId: updated.launchboxId,
          metadataSource: updated.metadataSource,
          enrichmentAttemptedAt: attemptIso,
          updatedAt: attemptIso,
        })
        .where(eq(games.id, game.id))
        .run();
      onGameChanged?.(game.id);

      return updated;
    } catch {
      // Enrichment is optional. Remember the attempt to avoid hammering a failing source.
      db.update(games)
        .set({ enrichmentAttemptedAt: attemptIso })
        .where(eq(games.id, game.id))
        .run();
      return { ...game, enrichmentAttemptedAt: attemptIso };
    }
  }

  function persistProviderResult(normalized: NormalizedCode, result: ProviderResult): StoredLookup {
    const nowIso = now().toISOString();
    const gameName = result.gameName?.trim() || result.title;
    const game = findOrCreateGame(gameName);
    const raw = result.raw === undefined ? null : JSON.stringify(result.raw);

    const product: ProductRow = {
      id: randomUUID(),
      gtin: normalized.gtin,
      code: normalized.code,
      codeFormat: normalized.format,
      title: result.title,
      platform: canonicalizePlatform(result.platform) ?? null,
      region: result.region ?? null,
      edition: result.edition ?? null,
      gameId: game.id,
      source: result.source,
      confidence: result.confidence,
      raw,
      verified: false,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    db.insert(products).values(product).run();
    db.insert(lookupCache)
      .values({
        gtin: normalized.gtin,
        status: "found",
        productId: product.id,
        source: result.source,
        raw,
        fetchedAt: nowIso,
        expiresAt: null,
      })
      .onConflictDoUpdate({
        target: lookupCache.gtin,
        set: {
          status: "found",
          productId: product.id,
          source: result.source,
          raw,
          fetchedAt: nowIso,
          expiresAt: null,
        },
      })
      .run();

    return { product, game };
  }

  async function fetchFromProviders(normalized: NormalizedCode): Promise<StoredLookup | null> {
    let found: ProviderResult | null = null;
    let lastError: ProviderUnavailableError | null = null;

    for (const provider of providers) {
      try {
        const result = await provider.lookup(normalized);
        if (result) {
          found = result;
          break;
        }
      } catch (error) {
        if (error instanceof ProviderUnavailableError) {
          lastError = error;
        } else {
          lastError = new ProviderUnavailableError(`${provider.name}: error inesperat`, {
            cause: error,
          });
        }
      }
    }

    const nowDate = now();
    const nowIso = nowDate.toISOString();

    if (!found) {
      // Never poison the cache when a provider failed (429, timeout, 5xx).
      if (lastError) throw lastError;

      const source = providers.map((provider) => provider.name).join(",") || null;
      const expiresAt = new Date(nowDate.getTime() + negativeTtlMs).toISOString();
      db.insert(lookupCache)
        .values({
          gtin: normalized.gtin,
          status: "not_found",
          productId: null,
          source,
          raw: null,
          fetchedAt: nowIso,
          expiresAt,
        })
        .onConflictDoUpdate({
          target: lookupCache.gtin,
          set: {
            status: "not_found",
            productId: null,
            source,
            raw: null,
            fetchedAt: nowIso,
            expiresAt,
          },
        })
        .run();
      return null;
    }

    const stored = persistProviderResult(normalized, found);
    const game = await enrichGame(stored.game, { platform: stored.product.platform });
    return { product: stored.product, game };
  }

  async function lookupCode(raw: string): Promise<LookupOutcome> {
    const normalized = normalizeCode(raw);

    // 1. Global catalog (shared by all users).
    const local = findProductWithGame(normalized.gtin);
    if (local) {
      const game = await enrichGame(local.game, { platform: local.product.platform });
      return { normalized, cached: true, product: local.product, game };
    }

    // 2. Fresh negative cache entry: do not call providers again.
    const cached = db.select().from(lookupCache).where(eq(lookupCache.gtin, normalized.gtin)).get();
    const nowDate = now();
    if (
      cached?.status === "not_found" &&
      cached.expiresAt !== null &&
      cached.expiresAt > nowDate.toISOString()
    ) {
      return { normalized, cached: true, product: null, game: null };
    }

    // 3. Coalesce concurrent lookups for the same barcode.
    const pending = inFlight.get(normalized.gtin);
    if (pending) {
      const stored = await pending;
      if (!stored) return { normalized, cached: true, product: null, game: null };
      return { normalized, cached: true, ...stored };
    }

    const flight = fetchFromProviders(normalized);
    inFlight.set(normalized.gtin, flight);
    try {
      const stored = await flight;
      if (!stored) return { normalized, cached: false, product: null, game: null };
      return { normalized, cached: false, ...stored };
    } finally {
      inFlight.delete(normalized.gtin);
    }
  }

  async function lookupTitleCode(raw: string): Promise<TitleCodeLookupOutcome> {
    const normalizedCode = normalizeTitleCode(raw);
    if (!normalizedCode) throw new InvalidTitleCodeError("Codi de títol no vàlid");

    const local = db
      .select({ titleCode: titleCodes, game: games })
      .from(titleCodes)
      .innerJoin(games, eq(titleCodes.gameId, games.id))
      .where(eq(titleCodes.code, normalizedCode))
      .get();
    if (local) {
      return { normalizedCode, cached: true, titleCode: local.titleCode, game: local.game };
    }

    const miss = db
      .select()
      .from(titleCodeMisses)
      .where(eq(titleCodeMisses.code, normalizedCode))
      .get();
    if (miss && miss.expiresAt > now().toISOString()) {
      return { normalizedCode, cached: true, titleCode: null, game: null };
    }

    const pending = inFlightTitleCodes.get(normalizedCode);
    if (pending) {
      const outcome = await pending;
      return { ...outcome, cached: true };
    }

    const flight = (async (): Promise<TitleCodeLookupOutcome> => {
      const nowDate = now();
      const nowIso = nowDate.toISOString();
      if (!titleCodeProvider) {
        return { normalizedCode, cached: false, titleCode: null, game: null };
      }

      const result = await titleCodeProvider.lookup(normalizedCode);
      if (!result) {
        const expiresAt = new Date(nowDate.getTime() + negativeTtlMs).toISOString();
        db.insert(titleCodeMisses)
          .values({
            code: normalizedCode,
            source: titleCodeProvider.name,
            fetchedAt: nowIso,
            expiresAt,
          })
          .onConflictDoUpdate({
            target: titleCodeMisses.code,
            set: { source: titleCodeProvider.name, fetchedAt: nowIso, expiresAt },
          })
          .run();
        return { normalizedCode, cached: false, titleCode: null, game: null };
      }

      const platform = canonicalizePlatform(result.platform) ?? null;
      const game = await enrichGame(findOrCreateGame(result.title), { platform });
      const displayCode = result.displayCode?.trim() || formatTitleCode(normalizedCode);
      const raw = result.raw === undefined ? null : JSON.stringify(result.raw);
      db.insert(titleCodes)
        .values({
          id: randomUUID(),
          code: normalizedCode,
          displayCode,
          gameId: game.id,
          platform,
          region: result.region ?? null,
          releaseYear: result.releaseYear ?? null,
          source: result.source,
          raw,
          createdAt: nowIso,
        })
        .onConflictDoUpdate({
          target: titleCodes.code,
          set: {
            displayCode,
            gameId: game.id,
            platform,
            region: result.region ?? null,
            releaseYear: result.releaseYear ?? null,
            source: result.source,
            raw,
          },
        })
        .run();

      const stored = db
        .select()
        .from(titleCodes)
        .where(eq(titleCodes.code, normalizedCode))
        .get();
      if (!stored) {
        return { normalizedCode, cached: false, titleCode: null, game: null };
      }
      return { normalizedCode, cached: false, titleCode: stored, game };
    })();

    inFlightTitleCodes.set(normalizedCode, flight);
    try {
      return await flight;
    } finally {
      inFlightTitleCodes.delete(normalizedCode);
    }
  }

  async function upsertManualProduct(input: ManualProductInput): Promise<ManualProductResult> {
    const nowIso = now().toISOString();
    const normalizedTitleCode = input.code ? normalizeTitleCode(input.code) : null;
    const normalized =
      input.code && !normalizedTitleCode ? normalizeCode(input.code) : null;
    const game = findOrCreateGame(input.title, {
      developer: input.developer,
      publisher: input.publisher,
    });

    let product: ProductRow | null = null;
    let titleCode: TitleCodeRow | null = null;

    if (normalizedTitleCode) {
      const existingCode = db
        .select()
        .from(titleCodes)
        .where(eq(titleCodes.code, normalizedTitleCode))
        .get();
      const displayCode = formatTitleCode(normalizedTitleCode);
      const platform =
        canonicalizePlatform(input.platform) ?? existingCode?.platform ?? null;
      const region = input.region?.trim() || existingCode?.region || null;
      const raw = JSON.stringify({ manual: true });
      db.insert(titleCodes)
        .values({
          id: randomUUID(),
          code: normalizedTitleCode,
          displayCode,
          gameId: game.id,
          platform,
          region,
          releaseYear: existingCode?.releaseYear ?? null,
          source: "manual",
          raw,
          createdAt: nowIso,
        })
        .onConflictDoUpdate({
          target: titleCodes.code,
          set: {
            displayCode,
            gameId: game.id,
            platform,
            region,
            source: "manual",
            raw,
          },
        })
        .run();
      titleCode =
        db.select().from(titleCodes).where(eq(titleCodes.code, normalizedTitleCode)).get() ?? null;
    } else if (normalized) {
      const existing = db.select().from(products).where(eq(products.gtin, normalized.gtin)).get();
      const platform = canonicalizePlatform(input.platform) ?? existing?.platform ?? null;
      const region = input.region?.trim() || existing?.region || null;
      const edition = input.edition?.trim() || existing?.edition || null;

      if (existing) {
        db.update(products)
          .set({
            code: normalized.code,
            codeFormat: normalized.format,
            title: input.title,
            platform,
            region,
            edition,
            gameId: game.id,
            source: "manual",
            confidence: 100,
            verified: true,
            updatedAt: nowIso,
          })
          .where(eq(products.id, existing.id))
          .run();
        product = {
          ...existing,
          code: normalized.code,
          codeFormat: normalized.format,
          title: input.title,
          platform,
          region,
          edition,
          gameId: game.id,
          source: "manual",
          confidence: 100,
          verified: true,
          updatedAt: nowIso,
        };
      } else {
        product = {
          id: randomUUID(),
          gtin: normalized.gtin,
          code: normalized.code,
          codeFormat: normalized.format,
          title: input.title,
          platform,
          region,
          edition,
          gameId: game.id,
          source: "manual",
          confidence: 100,
          raw: JSON.stringify({ manual: true }),
          verified: true,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        db.insert(products).values(product).run();
      }

      db.insert(lookupCache)
        .values({
          gtin: normalized.gtin,
          status: "found",
          productId: product.id,
          source: "manual",
          raw: null,
          fetchedAt: nowIso,
          expiresAt: null,
        })
        .onConflictDoUpdate({
          target: lookupCache.gtin,
          set: {
            status: "found",
            productId: product.id,
            source: "manual",
            fetchedAt: nowIso,
            expiresAt: null,
          },
        })
        .run();
    }

    onGameChanged?.(game.id);
    const enrichedGame = await enrichGame(game, {
      platform: input.platform ?? product?.platform ?? titleCode?.platform ?? null,
    });
    onGameChanged?.(game.id);
    return { game: enrichedGame, product, normalized, titleCode };
  }

  function upsertMetadataCandidate(candidate: GameMetadata): GameRow {
    const source = candidate.source.trim() || "unknown";
    const numericId = Number.parseInt(candidate.externalId, 10);
    const hasNumericId = Number.isFinite(numericId);
    const nowIso = now().toISOString();
    const genres = candidate.genres.map((genre) => genre.trim()).filter(Boolean);

    let game: GameRow | undefined;
    if (hasNumericId) {
      if (source === "launchbox") {
        game = db.select().from(games).where(eq(games.launchboxId, numericId)).get();
      } else if (source === "igdb") {
        game = db.select().from(games).where(eq(games.igdbId, numericId)).get();
      }
    }
    if (!game) {
      game = db
        .select()
        .from(games)
        .where(sql`lower(${games.name}) = lower(${candidate.name})`)
        .get();
    }

    if (!game) {
      game = {
        id: randomUUID(),
        name: candidate.name,
        summary: candidate.summary ?? null,
        coverUrl: candidate.coverUrl ?? null,
        igdbId: source === "igdb" && hasNumericId ? numericId : null,
        launchboxId: source === "launchbox" && hasNumericId ? numericId : null,
        metadataSource: source,
        developer: candidate.developer ?? null,
        publisher: candidate.publisher ?? null,
        genres: genres.length > 0 ? JSON.stringify(genres) : null,
        releaseDate: candidate.releaseDate ?? null,
        esrb: candidate.esrb ?? null,
        enrichmentAttemptedAt: nowIso,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      db.insert(games).values(game).run();
      onGameChanged?.(game.id);
      return game;
    }

    const updated: GameRow = {
      ...game,
      summary: candidate.summary ?? game.summary,
      coverUrl: candidate.coverUrl ?? game.coverUrl,
      igdbId: source === "igdb" && hasNumericId ? numericId : game.igdbId,
      launchboxId: source === "launchbox" && hasNumericId ? numericId : game.launchboxId,
      metadataSource: source,
      developer: candidate.developer ?? game.developer,
      publisher: candidate.publisher ?? game.publisher,
      genres: genres.length > 0 ? JSON.stringify(genres) : game.genres,
      releaseDate: candidate.releaseDate ?? game.releaseDate,
      esrb: candidate.esrb ?? game.esrb,
      enrichmentAttemptedAt: game.enrichmentAttemptedAt ?? nowIso,
      updatedAt: nowIso,
    };

    db.update(games)
      .set({
        summary: updated.summary,
        coverUrl: updated.coverUrl,
        igdbId: updated.igdbId,
        launchboxId: updated.launchboxId,
        metadataSource: updated.metadataSource,
        developer: updated.developer,
        publisher: updated.publisher,
        genres: updated.genres,
        releaseDate: updated.releaseDate,
        esrb: updated.esrb,
        enrichmentAttemptedAt: updated.enrichmentAttemptedAt,
        updatedAt: updated.updatedAt,
      })
      .where(eq(games.id, game.id))
      .run();
    onGameChanged?.(game.id);

    return updated;
  }

  /** Clears metadata and retries the provider chain (LaunchBox -> IGDB). */
  async function retryEnrichment(
    gameId: string,
    context: { platform?: string | null } = {},
  ): Promise<GameRow | null> {
    const current = db.select().from(games).where(eq(games.id, gameId)).get();
    if (!current) return null;
    const platformHint = canonicalizePlatform(context.platform);

    const nowIso = now().toISOString();
    db.update(games)
      .set({
        summary: null,
        coverUrl: null,
        igdbId: null,
        launchboxId: null,
        metadataSource: null,
        developer: null,
        publisher: null,
        genres: null,
        releaseDate: null,
        esrb: null,
        enrichmentAttemptedAt: null,
        updatedAt: nowIso,
      })
      .where(eq(games.id, gameId))
      .run();

    const reset: GameRow = {
      ...current,
      summary: null,
      coverUrl: null,
      igdbId: null,
      launchboxId: null,
      metadataSource: null,
      developer: null,
      publisher: null,
      genres: null,
      releaseDate: null,
      esrb: null,
      enrichmentAttemptedAt: null,
      updatedAt: nowIso,
    };

    return enrichGame(reset, { platform: platformHint });
  }

  return {
    lookupCode,
    lookupTitleCode,
    upsertManualProduct,
    upsertMetadataCandidate,
    retryEnrichment,
  };
}

/**
 * Rewrites legacy platform labels already stored in SQLite (e.g. LaunchBox's
 * "Sony Playstation 5") to the app's canonical names. Safe to run on startup.
 */
export function normalizeStoredPlatforms(db: Db): number {
  let changed = 0;

  for (const row of db
    .select({ id: products.id, platform: products.platform })
    .from(products)
    .all()) {
    const platform = canonicalizePlatform(row.platform);
    if (platform === row.platform) continue;
    db.update(products).set({ platform }).where(eq(products.id, row.id)).run();
    changed += 1;
  }

  for (const row of db
    .select({ code: titleCodes.code, platform: titleCodes.platform })
    .from(titleCodes)
    .all()) {
    const platform = canonicalizePlatform(row.platform);
    if (platform === row.platform) continue;
    db.update(titleCodes).set({ platform }).where(eq(titleCodes.code, row.code)).run();
    changed += 1;
  }

  for (const row of db
    .select({ id: libraryItems.id, platform: libraryItems.platform })
    .from(libraryItems)
    .all()) {
    const platform = canonicalizePlatform(row.platform) ?? "Other";
    if (platform === row.platform) continue;
    db.update(libraryItems).set({ platform }).where(eq(libraryItems.id, row.id)).run();
    changed += 1;
  }

  for (const row of db
    .select({ id: wishlistItems.id, platform: wishlistItems.platform })
    .from(wishlistItems)
    .all()) {
    const platform = canonicalizePlatform(row.platform) ?? "Other";
    if (platform === row.platform) continue;
    db.update(wishlistItems).set({ platform }).where(eq(wishlistItems.id, row.id)).run();
    changed += 1;
  }

  return changed;
}

export type CatalogService = ReturnType<typeof createCatalogService>;
